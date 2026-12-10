/**
 * The website chat widget, served as /api/public/ai/widget.js. Customers paste:
 *   <script src="https://<erp-host>/api/public/ai/widget.js" data-key="<widget token>" async></script>
 * Plain JS in a shadow root (the host page's CSS can't break it, and it can't break the page).
 * Text is always inserted as text (never HTML), links are made clickable separately.
 */
export const WIDGET_JS = String.raw`(function () {
  var s = document.currentScript || document.querySelector('script[data-key][src*="/api/public/ai/widget.js"]');
  if (!s || window.__bossChat) return; window.__bossChat = 1;
  var key = s.getAttribute('data-key'), base = new URL(s.src).origin + '/api/public/ai/' + encodeURIComponent(key);
  var store = function (k, v) { try { if (v === undefined) return localStorage.getItem('bosschat_' + k); localStorage.setItem('bosschat_' + k, v) } catch (e) { return null } };
  var visitor = store('visitor'); if (!visitor) { visitor = (crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random().toString(16).slice(2)); store('visitor', visitor) }
  var conv = Number(store('conv_' + key)) || null, lastId = 0, open = false, busy = false, poll = null, cfg = null;

  fetch(base + '/config').then(function (r) { return r.ok ? r.json() : null }).then(function (c) { if (c && c.online) { cfg = c; build() } }).catch(function () {});

  function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e }
  function build() {
    var host = el('div'); host.style.cssText = 'position:fixed;z-index:2147483000;bottom:0;right:0;'; document.body.appendChild(host);
    var root = host.attachShadow ? host.attachShadow({ mode: 'open' }) : host, c = cfg.colour || '#2563eb';
    var st = el('style'); st.textContent =
      '*{box-sizing:border-box;font-family:-apple-system,"Segoe UI",Roboto,Arial,sans-serif}' +
      '.btn{position:fixed;right:20px;bottom:20px;width:58px;height:58px;border-radius:50%;border:0;background:' + c + ';color:#fff;cursor:pointer;box-shadow:0 8px 24px rgba(0,0,0,.25);display:flex;align-items:center;justify-content:center;transition:transform .15s}' +
      '.btn:hover{transform:scale(1.06)}.btn svg{width:28px;height:28px}' +
      '.panel{position:fixed;right:20px;bottom:92px;width:370px;max-width:calc(100vw - 24px);height:560px;max-height:calc(100vh - 110px);background:#fff;border-radius:16px;box-shadow:0 16px 48px rgba(0,0,0,.25);display:none;flex-direction:column;overflow:hidden;color:#0f172a}' +
      '.panel.on{display:flex}.head{background:' + c + ';color:#fff;padding:14px 16px;display:flex;align-items:center;gap:10px}' +
      '.head b{flex:1;font-size:15px}.head small{display:block;font-weight:400;opacity:.85;font-size:11.5px}.x{background:none;border:0;color:#fff;font-size:22px;cursor:pointer;line-height:1;padding:0 4px}' +
      '.msgs{flex:1;overflow-y:auto;padding:14px;display:flex;flex-direction:column;gap:8px;background:#f8fafc}' +
      '.m{max-width:85%;padding:9px 12px;border-radius:14px;font-size:14px;line-height:1.45;white-space:pre-wrap;word-wrap:break-word}' +
      '.m a{color:inherit;text-decoration:underline}.bot{background:#fff;border:1px solid #e2e8f0;align-self:flex-start;border-bottom-left-radius:4px}' +
      '.me{background:' + c + ';color:#fff;align-self:flex-end;border-bottom-right-radius:4px}.staff{background:#ecfdf5;border:1px solid #a7f3d0;align-self:flex-start}' +
      '.sys{align-self:center;font-size:11.5px;color:#64748b;text-align:center}.who{font-size:10.5px;color:#64748b;margin-bottom:2px}' +
      '.typing{align-self:flex-start;color:#94a3b8;font-size:13px;padding:4px 8px}' +
      '.bar{display:flex;gap:8px;padding:10px;border-top:1px solid #e2e8f0;background:#fff}' +
      '.bar textarea{flex:1;resize:none;border:1px solid #cbd5e1;border-radius:10px;padding:9px 10px;font-size:14px;max-height:96px;outline:none}' +
      '.bar textarea:focus{border-color:' + c + '}.send{border:0;background:' + c + ';color:#fff;border-radius:10px;padding:0 14px;cursor:pointer;font-weight:600}' +
      '.send:disabled{opacity:.5;cursor:default}.foot{font-size:10.5px;color:#94a3b8;text-align:center;padding:0 0 8px;background:#fff}' +
      '@media (max-width:480px){.panel{right:0;bottom:0;width:100vw;max-width:100vw;height:100%;max-height:100%;border-radius:0}.btn{right:14px;bottom:14px}}';
    root.appendChild(st);
    var btn = el('button', 'btn'); btn.setAttribute('aria-label', 'Chat with us');
    btn.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>';
    var panel = el('div', 'panel'), head = el('div', 'head'), title = el('b', null, cfg.botName), x = el('button', 'x', '×');
    title.appendChild(el('small', null, cfg.org ? cfg.org : 'We reply in seconds'));
    head.appendChild(title); head.appendChild(x);
    var msgs = el('div', 'msgs'), bar = el('div', 'bar'), ta = el('textarea'), send = el('button', 'send', 'Send');
    ta.rows = 1; ta.placeholder = 'Type your message…'; ta.maxLength = 1000;
    bar.appendChild(ta); bar.appendChild(send);
    panel.appendChild(head); panel.appendChild(msgs); panel.appendChild(bar); panel.appendChild(el('div', 'foot', 'AI assistant · replies may be checked by our team'));
    root.appendChild(panel); root.appendChild(btn);

    function linkify(node, text) {
      var re = /(https?:\/\/[^\s<]+[^\s<.,;:!?)\]'"])/g, last = 0, m;
      while ((m = re.exec(text))) { node.appendChild(document.createTextNode(text.slice(last, m.index))); var a = el('a', null, m[1]); a.href = m[1]; a.target = '_blank'; a.rel = 'noopener nofollow'; node.appendChild(a); last = m.index + m[1].length }
      node.appendChild(document.createTextNode(text.slice(last)));
    }
    function add(role, text, who) {
      if (role === 'system') { msgs.appendChild(el('div', 'sys', text)); msgs.scrollTop = msgs.scrollHeight; return }
      var wrap = el('div', 'm ' + (role === 'user' ? 'me' : role === 'staff' ? 'staff' : 'bot'));
      if (role === 'staff') wrap.appendChild(el('div', 'who', who || 'Team'));
      var body = el('div'); linkify(body, String(text).replace(/\*\*(.+?)\*\*/g, '$1')); wrap.appendChild(body);
      msgs.appendChild(wrap); msgs.scrollTop = msgs.scrollHeight;
    }
    function take(list) { (list || []).forEach(function (m) { if (m.id > lastId) { lastId = m.id; if (m.role !== 'user' || !m.mine) add(m.role, m.content, m.author) } }) }
    function load() {
      if (!conv) return Promise.resolve();
      return fetch(base + '/messages?visitorId=' + encodeURIComponent(visitor) + '&conversationId=' + conv + '&after=' + lastId)
        .then(function (r) { return r.ok ? r.json() : null }).then(function (d) { if (d) take(d.messages) }).catch(function () {});
    }
    function toggle(v) {
      open = v; panel.classList.toggle('on', v);
      if (v) { if (!msgs.childNodes.length) { add('assistant', cfg.greeting); load() } setTimeout(function () { ta.focus() }, 50); poll = setInterval(load, 6000) }
      else clearInterval(poll);
    }
    btn.onclick = function () { toggle(!open) }; x.onclick = function () { toggle(false) };
    function submit() {
      var text = ta.value.trim(); if (!text || busy) return;
      busy = true; send.disabled = true; ta.value = ''; add('user', text);
      var typing = el('div', 'typing', cfg.botName + ' is typing…'); msgs.appendChild(typing); msgs.scrollTop = msgs.scrollHeight;
      fetch(base + '/chat', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ visitorId: visitor, conversationId: conv, message: text, page: location.href.slice(0, 480) }) })
        .then(function (r) { return r.json().then(function (d) { return { ok: r.ok, d: d } }) })
        .then(function (res) {
          typing.remove();
          if (!res.ok) { add('system', res.d && res.d.error ? res.d.error : 'Sorry, something went wrong. Please try again.'); return }
          conv = res.d.conversationId; store('conv_' + key, String(conv));
          (res.d.messages || []).forEach(function (m) { m.mine = true }); take(res.d.messages);
        })
        .catch(function () { typing.remove(); add('system', 'Connection problem — please try again.') })
        .then(function () { busy = false; send.disabled = false; ta.focus() });
    }
    send.onclick = submit;
    ta.addEventListener('keydown', function (e) { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); submit() } });
  }
})();`
