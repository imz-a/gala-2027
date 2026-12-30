/* ============================================================
   提词器同步桥（主站侧）  gala/prompter-bridge.js
   ------------------------------------------------------------
   · 在顶栏加「提词器」按钮 + 弹层（二维码 / 网址 / 同步状态）
   · 监听「当前页 + 伴奏进度 + 歌词句」，把状态广播出去：
       { 歌曲, 是否在播, 播放位置, 当前句序号, 总句数, 时长 }
   · 传输通道（两条同时用，谁通用谁）：
       1) MQTT over WSS（公共 broker，跨设备：电脑 → iPad）
       2) BroadcastChannel（同一浏览器里的另一个窗口 / 标签页，离线也能用）
   · iPad 端页面：prompter/index.html（读取同一份 lyrics.js，用位置自行算歌词）
   ============================================================ */
(function () {
  'use strict';
  if (window.GalaPrompterBridge) return;

  var TOPIC_ROOT = 'gala2027';
  var DEFAULT_ROOM = 'gala10-2027-7k3f';
  var BROKERS = [
    'wss://broker.emqx.io:8084/mqtt',
    'wss://test.mosquitto.org:8081/mqtt',
    'wss://broker.hivemq.com:8884/mqtt'
  ];
  var GH_FALLBACK = 'https://imz-a.github.io/gala-2027/';
  var LY = window.GALA_LYRICS || {};
  var TICK_MS = 150;
  var HEARTBEAT_MS = 1500;

  function perfNow() { return (window.performance && performance.now) ? performance.now() : Date.now(); }
  function sanitizeRoom(s) {
    s = String(s || '').toLowerCase().replace(/[^a-z0-9_-]/g, '').slice(0, 24);
    return s || DEFAULT_ROOM;
  }
  var qs = new URLSearchParams(location.search);
  var room = sanitizeRoom(qs.get('room') || qs.get('r'));
  var T_STATE = TOPIC_ROOT + '/' + room + '/state';
  var T_HELLO = TOPIC_ROOT + '/' + room + '/hello';

  var prompterUrl = (function () {
    var base;
    if (/^https?:$/.test(location.protocol)) {
      base = location.origin + location.pathname.replace(/[^/]*$/, '');
    } else {
      base = GH_FALLBACK;   // 本地 file:// 双击打开时，二维码指向线上地址（iPad 用线上版）
    }
    return base + 'prompter/?r=' + encodeURIComponent(room);
  })();

  /* ---------------- 读取主站当前状态 ---------------- */
  function readState() {
    var s = document.querySelector('.slide.active');
    if (!s) return null;
    var id = s.dataset.id || '';
    var isSong = s.classList.contains('song') || s.dataset.type === 'song';
    var o = {
      slide: id,
      kind: s.dataset.type || '',
      title: s.dataset.title || (id === 'cover' ? '封面' : id),
      song: '', name: '', by: '',
      playing: false, pos: 0, dur: 0, line: -1, n: 0
    };
    if (isSong) {
      o.song = id;
      var nameEl = s.querySelector('.song-title');
      o.name = nameEl ? nameEl.textContent.trim() : o.title;
      o.by = Array.prototype.map.call(s.querySelectorAll('.singers b'), function (b) {
        return b.textContent.trim();
      }).filter(Boolean).join('、');
      var a = s.querySelector('.player audio');
      if (a) {
        o.pos = isFinite(a.currentTime) ? a.currentTime : 0;
        o.dur = isFinite(a.duration) ? a.duration : 0;
        o.playing = !a.paused && !a.ended;
      }
      var lines = (LY[id] && LY[id].lines) || [];
      o.n = lines.length;
      var idx = -1;
      for (var i = 0; i < lines.length; i++) {
        if (o.pos + 0.15 >= lines[i][0]) idx = i;
        else break;
      }
      o.line = idx;
    }
    return o;
  }

  var seq = 0;
  function buildMessage(o) {
    return {
      v: 1, t: 's', room: room,
      slide: o.slide, kind: o.kind, title: o.title,
      song: o.song, name: o.name, by: o.by,
      playing: o.playing,
      pos: Math.round(o.pos * 1000) / 1000,
      dur: Math.round(o.dur * 1000) / 1000,
      line: o.line, n: o.n,
      seq: ++seq, ts: Date.now()
    };
  }

  /* ---------------- 广播 ---------------- */
  var lastSent = 0, lastSig = '';
  var client = null;          // 当前 MQTT 客户端（link 就绪后赋值）
  var bc = null;

  function publish(msg) {
    var str = JSON.stringify(msg);
    if (bc) { try { bc.postMessage(str); } catch (e) {} }
    if (client && client.ready) { try { client.publish(T_STATE, str); } catch (e) {} }
  }

  function tick(force) {
    var o = readState();
    if (!o) return;
    var now = perfNow();
    var gap = now - lastSent;
    if (gap < 80) return;
    var sig = sigOf(o);
    var changed = sig !== lastSig;
    if (changed) lastSig = sig;
    if (!(changed || force === true || gap >= HEARTBEAT_MS)) return;
    lastSent = now;
    publish(buildMessage(o));
  }
  function sigOf(o) {
    return [o.slide, o.playing ? 1 : 0, o.line, Math.round(o.pos * 2), o.song].join('|');
  }

  /* ---------------- 提词器在线状态（收到 hi 即视为在线） ---------------- */
  var peer = { at: 0, seen: false, lead: 2, via: '' };
  var pendingEcho = 0;      // 提词器 hello 里带的它本机时间戳，回复时原样带回（它据此估算往返延迟）
  var lastReplyAt = 0;
  function handleHello(payload, via) {
    peer.at = perfNow();
    peer.seen = true;
    peer.via = via;
    try {
      var m = JSON.parse(payload);
      if (m && typeof m.lead === 'number' && isFinite(m.lead)) peer.lead = m.lead;
      if (m && typeof m.ts === 'number' && isFinite(m.ts)) pendingEcho = m.ts;
    } catch (e) {}
  }
  // 收到 hello 立刻回一条带 echo 的状态（不等节流），提词器用它校准单向延迟
  function replyNow() {
    var now = perfNow();
    if (now - lastReplyAt < 100) return;
    var o = readState();
    if (!o) return;
    lastReplyAt = now;
    lastSent = now;
    lastSig = sigOf(o);
    var msg = buildMessage(o);
    msg.echo = pendingEcho || 0;
    publish(msg);
  }

  try {
    if (typeof BroadcastChannel === 'function') {
      bc = new BroadcastChannel('gala-prompter-' + room);
      bc.onmessage = function (ev) { handleHello(ev.data, 'bc'); replyNow(); };
    }
  } catch (e) { bc = null; }

  /* ---------------- MQTT 连接（多 broker 自动切换） ---------------- */
  var net = { state: 'offline', url: BROKERS[0] };
  var link = null;
  function startLink() {
    if (!window.GalaMqtt || !window.GalaMqtt.link) return;
    link = window.GalaMqtt.link({
      urls: BROKERS,
      keepalive: 30,
      clientId: 'gala_main_' + Math.random().toString(36).slice(2, 10),
      onStatus: function (s) {
        net.state = s.state;
        net.url = s.url;
        if (s.state !== 'online' && client) {
          // 连接断开后旧的 client 不再可用
          if (!client.ready) client = null;
        }
      },
      onReady: function (c) {
        client = c;
        c.subscribe(T_HELLO);
        tick(true);
      },
      onMessage: function (topic, payload) {
        if (topic === T_HELLO) { handleHello(payload, 'mqtt'); replyNow(); }
      }
    });
  }

  // 主页可见性恢复 / 切页后立即补发一条
  document.addEventListener('visibilitychange', function () { if (!document.hidden) tick(true); });
  window.addEventListener('hashchange', function () { tick(true); });
  ['play', 'pause', 'seeked', 'ended', 'timeupdate', 'loadedmetadata', 'durationchange', 'emptied'].forEach(function (ev) {
    document.addEventListener(ev, function () { tick(); }, true);
  });
  setInterval(function () { tick(); }, TICK_MS);

  /* ---------------- 状态查询（给弹层 & 调试用） ---------------- */
  function hostOf(url) {
    return String(url || '').replace(/^wss?:\/\//, '').split('/')[0].replace(/:\d+$/, '');
  }
  function fmt(sec) {
    if (!isFinite(sec) || sec < 0) return '--:--';
    var s = Math.floor(sec);
    return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
  }
  function leadText(n) {
    n = Number(n) || 0;
    if (n <= 0) return '不提前（与大屏同步）';
    return '提前 ' + (Math.round(n * 10) / 10) + ' 秒';
  }
  function getStatus() {
    var now = perfNow();
    return {
      room: room,
      prompterUrl: prompterUrl,
      net: { state: net.state, url: net.url, host: hostOf(net.url) },
      peer: {
        seen: peer.seen,
        online: peer.seen && (now - peer.at) < 8000,
        ageMs: peer.seen ? Math.round(now - peer.at) : -1,
        lead: peer.lead,
        via: peer.via
      },
      current: readState()
    };
  }

  /* ---------------- 顶栏按钮 + 弹层 ---------------- */
  var modal = null, modalOpen = false, statusTimer = 0, qrLoaded = false, toastTimer = 0;

  function buildUI() {
    var topActions = document.querySelector('.top-actions');
    if (!topActions) return;
    if (!document.getElementById('btn-prompter')) {
      var btn = document.createElement('button');
      btn.className = 'chip-btn';
      btn.id = 'btn-prompter';
      btn.type = 'button';
      btn.title = '提词器同步：iPad 扫码打开提词器，跟着本页歌词滚动';
      btn.innerHTML =
        '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
        '<rect x="3.2" y="4" width="17.6" height="13" rx="2.2"/><path d="M8 20.5h8M12 17v3.5"/><path d="M7.4 8.8h9.2M7.4 12.4h5.6"/></svg>' +
        '<span>提词器</span>';
      btn.addEventListener('click', openModal);
      topActions.insertBefore(btn, topActions.firstChild);
    }

    modal = document.createElement('div');
    modal.id = 'prompter-modal';
    modal.className = 'pm-overlay';
    modal.hidden = true;
    modal.innerHTML =
      '<div class="pm-panel" role="dialog" aria-modal="true" aria-labelledby="pm-title">' +
        '<button class="pm-close" id="pm-close" type="button" aria-label="关闭提词器面板">' +
          '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>' +
        '</button>' +
        '<header class="pm-head">' +
          '<p class="eyebrow">PROMPTER · iPad 提词器</p>' +
          '<h2 id="pm-title">提词器同步</h2>' +
          '<p class="pm-sub">放在台前的 iPad 会跟着这一页的歌词滚动，可设成比大屏提前 0–5 秒切到下一句</p>' +
        '</header>' +
        '<div class="pm-body">' +
          '<div class="pm-qr-col">' +
            '<div class="pm-qr" id="pm-qr"><span class="pm-qr-wait">二维码生成中…</span></div>' +
            '<p class="pm-qr-tip">用 iPad 相机扫码打开提词器</p>' +
            '<button class="pm-url" id="pm-url" type="button" title="点击复制网址"></button>' +
          '</div>' +
          '<div class="pm-info-col">' +
            '<ul class="pm-status">' +
              '<li><span class="pm-dot" id="pm-dot-net"></span><div><b>同步通道</b><small id="pm-net">连接中…</small></div></li>' +
              '<li><span class="pm-dot" id="pm-dot-peer"></span><div><b>iPad 提词器</b><small id="pm-peer">等待打开…</small></div></li>' +
              '<li><span class="pm-dot" id="pm-dot-cur"></span><div><b>当前同步</b><small id="pm-cur">—</small></div></li>' +
            '</ul>' +
            '<ol class="pm-steps">' +
              '<li><b>先联网</b>电脑和 iPad 都要能上网（同一个 Wi-Fi 或手机热点都行）；现场离线打开时会连不上，等有网再开提词器</li>' +
              '<li><b>打开提词器</b>iPad 相机扫左边二维码（或 Safari 输入上面网址），点一下屏幕进入提词器；建议横屏、调高亮度</li>' +
              '<li><b>开始唱</b>翻到唱歌页点播放，提词器自动跟着滚；提词器右上角可调「提前几秒」和字号</li>' +
            '</ol>' +
            '<p class="pm-foot">房间号 <code>' + room + '</code> · 主站加 <code>?room=xxx</code>、提词器用 <code>?r=xxx</code> 可换房间</p>' +
          '</div>' +
        '</div>' +
        '<span class="pm-toast" id="pm-toast" hidden></span>' +
      '</div>';
    (document.getElementById('stage') || document.body).appendChild(modal);

    modal.querySelector('#pm-url').textContent = prompterUrl;
    modal.querySelector('#pm-url').addEventListener('click', copyUrl);
    modal.querySelector('#pm-close').addEventListener('click', closeModal);
    modal.addEventListener('click', function (e) { if (e.target === modal) closeModal(); });

    // 弹层内的指针 / 滚轮事件不要冒泡到舞台（否则可能触发翻页手势）
    ['pointerdown', 'pointermove', 'pointerup', 'pointercancel', 'wheel', 'touchstart', 'touchmove'].forEach(function (ev) {
      modal.addEventListener(ev, function (e) { e.stopPropagation(); }, { passive: true });
    });

    // 弹层打开时拦下键盘：Esc 关闭，方向键等不再翻页
    window.addEventListener('keydown', function (e) {
      if (!modalOpen) return;
      if (e.key === 'Escape') closeModal();
      e.stopPropagation();
      e.preventDefault();
    }, true);
  }

  function flash(text) {
    var t = modal && modal.querySelector('#pm-toast');
    if (!t) return;
    t.textContent = text;
    t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.hidden = true; }, 1800);
  }

  function copyUrl() {
    var done = function () { flash('网址已复制'); };
    var fail = function () { flash('复制失败：请长按网址手动复制'); };
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(prompterUrl).then(done, fail);
      } else fail();
    } catch (e) { fail(); }
  }

  function loadScript(src, cb) {
    var s = document.createElement('script');
    s.src = src;
    s.onload = function () { cb(null); };
    s.onerror = function () { cb(new Error('load fail')); };
    document.head.appendChild(s);
  }

  function ensureQr() {
    if (qrLoaded) return;
    var box = modal.querySelector('#pm-qr');
    if (!box) return;
    loadScript('vendor/qrcode.js?v=1', function (err) {
      qrLoaded = true;
      if (err || typeof window.qrcode !== 'function') {
        box.innerHTML = '<span class="pm-qr-err">二维码加载失败<br>请在 iPad 上手动输入下方网址</span>';
        return;
      }
      try {
        var q = window.qrcode(0, 'M');
        q.addData(prompterUrl);
        q.make();
        box.innerHTML = q.createSvgTag(6, 2);
      } catch (e) {
        box.innerHTML = '<span class="pm-qr-err">二维码生成失败<br>请手动输入下方网址</span>';
      }
    });
  }

  function setDot(id, cls) {
    var d = modal.querySelector(id);
    if (d) { d.className = 'pm-dot ' + cls; }
  }
  function setText(id, text) {
    var n = modal.querySelector(id);
    if (n && n.textContent !== text) n.textContent = text;
  }

  function renderStatus() {
    if (!modal || !modalOpen) return;
    var st = getStatus();
    // 1) 同步通道
    if (st.net.state === 'online') {
      setDot('#pm-dot-net', 'ok');
      setText('#pm-net', '已连接 · ' + st.net.host);
    } else if (st.net.state === 'offline') {
      setDot('#pm-dot-net', 'bad');
      setText('#pm-net', '未连接：电脑当前无法上网，提词器同步不可用');
    } else {
      setDot('#pm-dot-net', 'wait');
      setText('#pm-net', st.net.state === 'reconnecting' ? '连接中断，正在重连…' : '连接中…');
    }
    // 2) 提词器
    if (st.peer.online) {
      setDot('#pm-dot-peer', 'ok');
      setText('#pm-peer', '已连接' + (st.peer.via === 'bc' ? '（本机窗口）' : '') + ' · ' + leadText(st.peer.lead));
    } else {
      setDot('#pm-dot-peer', 'idle');
      setText('#pm-peer', st.peer.seen ? '刚才还在，现在断开了（会自动重连）' : '等待 iPad 打开提词器…');
    }
    // 3) 当前同步内容
    var c = st.current;
    if (!c) {
      setDot('#pm-dot-cur', 'idle');
      setText('#pm-cur', '—');
    } else if (c.song) {
      var state = c.playing ? '播放中' : (c.pos > 0.05 ? '已暂停' : '就绪（还没点播放）');
      var lineTxt = c.n ? (c.line >= 0 ? ' · 第 ' + (c.line + 1) + '/' + c.n + ' 句' : ' · 前奏') : '';
      setDot('#pm-dot-cur', c.playing ? 'ok' : 'wait');
      setText('#pm-cur', '《' + c.name + '》' + (c.by ? ' · ' + c.by : '') + ' · ' + state + ' ' + fmt(c.pos) + ' / ' + fmt(c.dur) + lineTxt);
    } else {
      setDot('#pm-dot-cur', 'idle');
      setText('#pm-cur', '未在唱歌页（当前：' + c.title + '），翻到唱歌页会自动切过去');
    }
  }

  function openModal() {
    if (!modal || modalOpen) return;
    modalOpen = true;
    modal.hidden = false;
    ensureQr();
    renderStatus();
    clearInterval(statusTimer);
    statusTimer = setInterval(renderStatus, 350);
  }
  function closeModal() {
    if (!modalOpen) return;
    modalOpen = false;
    if (modal) modal.hidden = true;
    clearInterval(statusTimer);
    statusTimer = 0;
  }

  buildUI();
  startLink();
  tick(true);
  // 页面空闲后提前把二维码库拉下来（只有 56KB），这样现场点开弹层二维码立刻出现
  setTimeout(function () { if (!qrLoaded) ensureQr(); }, 2600);

  window.GalaPrompterBridge = {
    room: room,
    prompterUrl: prompterUrl,
    brokers: BROKERS.slice(),
    getStatus: getStatus,
    open: openModal,
    close: closeModal,
    _tick: tick
  };
})();
