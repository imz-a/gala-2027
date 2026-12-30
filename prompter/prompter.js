/* ============================================================
   提词器脚本（iPad 端）  gala/prompter/prompter.js
   ------------------------------------------------------------
   数据流：
     主站(电脑) --MQTT/WSS 或 BroadcastChannel--> 本页
     消息里只有「哪首歌 / 是否在播 / 播放位置 / 时长」，
     歌词句用本页加载的 ../lyrics.js 自己算（切句规则与主站一致：
     t + 0.15 >= 句时间），所以：
       · 显示时间 = 播放位置 + 提前量(lead)，lead=0 时与大屏同一瞬间切句；
       · 本地每帧外推进度并平滑修正网络抖动，滚动是逐帧连续的；
       · 主站暂停 / 拖动 / 切歌 / 换页都会在 ~0.2 秒内跟上。
   ============================================================ */
(function () {
  'use strict';

  var LY = window.GALA_LYRICS || {};
  var SONG_NAMES = { suyan: '素颜', chengdu: '成都', duo: '朵', taotai: '淘汰', pipa: '琵琶行', dongjie: '冻结' };
  var BROKERS = ['wss://broker.emqx.io:8084/mqtt', 'wss://test.mosquitto.org:8081/mqtt', 'wss://broker.hivemq.com:8884/mqtt'];
  var DEFAULT_ROOM = 'gala10-2027-7k3f';
  var LS_LEAD = 'gala_prompter_lead_v1';
  var LS_FS = 'gala_prompter_fs_v1';
  var LEADS = [0, 1, 2, 3, 5];
  var FSS = [1, 1.15, 1.3];
  var FS_LABEL = { '1': '标准', '1.15': '大', '1.3': '特大' };
  var ANCHOR = 0.36;         // 当前句中心挂在滚动区高度的 36% 处（下面留给接下来几句）
  var LINE_THRESHOLD = 0.15; // 与主站一致
  var GAP_NOTE_MIN = 4;      // 距下一句 >= 4 秒时显示「间奏」提示
  var STALE_MS = 4500;       // 主站超过这么久没发状态 → 视为失联、画面冻结
  var HI_MS = 2000;          // 向主站打招呼（同时上报提前量）的间隔
  var MQTT_COMP = 0.07;      // MQTT 单向传输的初始补偿（秒），之后按 hello 往返延迟自适应
  var comp = MQTT_COMP;

  function $(id) { return document.getElementById(id); }
  function perfNow() { return (window.performance && performance.now) ? performance.now() : Date.now(); }
  function setTxt(el, s) { if (el && el._t !== s) { el._t = s; el.textContent = s; } }
  function setClass(el, c) { if (el && el._c !== c) { el._c = c; el.className = c; } }
  function fmt(sec) {
    if (!isFinite(sec) || sec < 0) sec = 0;
    var s = Math.floor(sec);
    return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
  }
  function sanitizeRoom(s) {
    s = String(s || '').toLowerCase().replace(/[^a-z0-9_-]/g, '').slice(0, 24);
    return s || DEFAULT_ROOM;
  }
  function hostOf(url) {
    return String(url || '').replace(/^wss?:\/\//, '').split('/')[0].replace(/:\d+$/, '');
  }

  var qs = new URLSearchParams(location.search);
  var room = sanitizeRoom(qs.get('r') || qs.get('room'));
  var T_STATE = 'gala2027/' + room + '/state';
  var T_HELLO = 'gala2027/' + room + '/hello';

  /* ---------------- DOM ---------------- */
  var app = $('app'), tpMain = $('tpMain'), track = $('track'), preRoll = $('preRoll'), idleEl = $('idle'),
      gapNote = $('gapNote'), alertEl = $('alert'),
      songName = $('songName'), songBy = $('songBy'), badge = $('badge'), badgeText = $('badgeText'),
      prKicker = $('prKicker'), prCount = $('prCount'), prNum = $('prNum'), prHint = $('prHint'), prPreview = $('prPreview'),
      idleKicker = $('idleKicker'), idleTitle = $('idleTitle'), idleSub = $('idleSub'),
      progFill = $('progFill'), tCur = $('tCur'), tDur = $('tDur'), lineInfo = $('lineInfo'),
      soloBar = $('soloBar'), soloRestart = $('soloRestart'), soloToggle = $('soloToggle'), soloExit = $('soloExit'),
      gate = $('gate'), sheet = $('sheet'), sheetClose = $('sheetClose'), sheetSync = $('sheetSync'), sheetRoom = $('sheetRoom'),
      leadChips = $('leadChips'), fontChips = $('fontChips'), soloSongs = $('soloSongs'), wakeTip = $('wakeTip'),
      toast = $('toast'), btnLead = $('btnLead'), btnFont = $('btnFont'), btnGear = $('btnGear');

  /* ---------------- 本地设置 ---------------- */
  var lead = 2, fs = 1;
  try {
    var v0 = parseFloat(localStorage.getItem(LS_LEAD));
    if (isFinite(v0) && v0 >= 0 && v0 <= 10) lead = Math.round(v0 * 10) / 10;
    var f0 = parseFloat(localStorage.getItem(LS_FS));
    if (isFinite(f0) && f0 >= 0.9 && f0 <= 1.5) fs = f0;
  } catch (e) {}

  /* ---------------- 状态 ---------------- */
  var sync = { got: false, song: '', name: '', by: '', slide: '', title: '', playing: false, dur: 0, anchorPos: 0, anchorAt: 0, lastMsgAt: 0 };
  var net = { state: 'connecting', url: BROKERS[0] };
  var solo = { on: false, song: '', playing: false, basePos: 0, baseAt: 0, ended: false };
  var client = null, link = null, bc = null;

  var renderedSong = '', lines = [], els = [], curIdx = -2, forceCenter = false;
  var disp = 0, lastFrame = 0, wasPlaying = false;
  var view = { kind: 'idle', idle: 'connecting' };
  var entered = false, sheetOpen = false, chromeOff = false, chromeTimer = 0;
  var lastBadge = '', idleKey = '', prKey = '', gapKey = '', lastFrac = -1, lastSheetAt = 0, alertShown = false;

  /* ---------------- 歌词 DOM ---------------- */
  function linesOf(id) { return (LY[id] && LY[id].lines) ? LY[id].lines : []; }

  function buildSong(id) {
    renderedSong = id;
    lines = linesOf(id);
    els = [];
    curIdx = -2;
    prKey = '';
    var frag = document.createDocumentFragment();
    for (var i = 0; i < lines.length; i++) {
      var el = document.createElement('div');
      el.className = 'pl';
      el._c = 'pl';
      var text = String(lines[i][1] || '');
      var sp = text.indexOf(' ');
      // 长句（琵琶行等）在第一个空格处拆成上下两行，避免超出屏幕
      if (text.length > 12 && sp > 0) {
        var a = document.createElement('span'); a.className = 'pa'; a.textContent = text.slice(0, sp).trim();
        var b = document.createElement('span'); b.className = 'pb'; b.textContent = text.slice(sp + 1).trim();
        el.appendChild(a); el.appendChild(b);
      } else {
        el.textContent = text;
      }
      frag.appendChild(el);
      els.push(el);
    }
    track.innerHTML = '';
    track.appendChild(frag);
    track.style.transform = 'translate3d(0,0,0)';
  }

  function centerOn(idx, instant) {
    var el = els[idx];
    if (!el) return;
    var vh = tpMain.clientHeight || 1;
    var ty = Math.round(vh * ANCHOR - (el.offsetTop + el.offsetHeight / 2));
    if (instant) track.style.transition = 'none';
    track.style.transform = 'translate3d(0,' + ty + 'px,0)';
    if (instant) { void track.offsetHeight; track.style.transition = ''; }
  }

  /* ---------------- 每帧计算显示状态 ---------------- */
  function computeView(now, dt) {
    var stale = sync.got && (now - sync.lastMsgAt > STALE_MS);

    /* ---- 独立模式（手动） ---- */
    if (solo.on) {
      if (solo.song !== renderedSong) { buildSong(solo.song); disp = solo.basePos; }
      var durs = lines.length ? lines[lines.length - 1][0] + 8 : 60;
      if (solo.playing) {
        var sp = solo.basePos + (now - solo.baseAt) / 1000;
        if (sp >= durs) { sp = durs; solo.basePos = durs; solo.playing = false; solo.ended = true; solo.baseAt = now; }
        disp = sp;
      } else {
        disp = solo.basePos;
      }
      return finishView(SONG_NAMES[solo.song] || solo.song, '独立模式 · 手动控制', durs, solo.playing, disp, false);
    }

    /* ---- 跟随主站 ---- */
    if (!sync.got) {
      return { kind: 'idle', idle: net.state === 'online' ? 'wait-main' : (net.state === 'reconnecting' || net.state === 'offline') ? 'reconnecting' : 'connecting' };
    }
    if (!sync.song) {
      return { kind: 'idle', idle: 'other', title: sync.title || sync.slide || '其他环节' };
    }
    if (sync.song !== renderedSong) {
      buildSong(sync.song);
      disp = sync.anchorPos;
    }
    var playing = sync.playing && !stale;
    var dur = sync.dur;
    if (playing) {
      var target = Math.min(sync.anchorPos + (now - sync.anchorAt) / 1000, dur > 0 ? dur : 1e9);
      disp += dt;
      var err = target - disp;
      if (Math.abs(err) > 0.6) disp = target;              // 拖动进度 / 大偏差：直接对齐
      else disp += err * Math.min(1, dt * 5);              // 小偏差：几帧内平滑收敛
      if (dur > 0 && disp > dur) disp = dur;
    } else if (!stale) {
      disp = sync.anchorPos;                                // 暂停：对齐到准确位置
    }                                                       // 失联：冻结在当前位置
    return finishView(sync.name || sync.slide, sync.by, dur, playing, disp, stale);
  }

  function finishView(name, by, dur, playing, pos, stale) {
    var tt = pos + lead;
    var idx = -1;
    for (var i = 0; i < lines.length; i++) {
      if (tt + LINE_THRESHOLD >= lines[i][0]) idx = i;
      else break;
    }
    return { kind: idx < 0 ? 'preroll' : 'track', name: name, by: by, dur: dur, playing: playing, pos: pos, tt: tt, idx: idx, stale: stale };
  }

  function frame(ts) {
    requestAnimationFrame(frame);
    var now = (typeof ts === 'number' && ts > 0) ? ts : perfNow();
    if (!lastFrame) lastFrame = now;
    var dt = Math.min(0.1, Math.max(0, (now - lastFrame) / 1000));
    lastFrame = now;

    var v = computeView(now, dt);
    view = v;
    render(v, now);

    // 系统偶尔会释放 wake lock（例如切后台回来）：每 8 秒检查一次，自动重新申请
    if (entered && wantAwake && !wakeLock && !document.hidden && now - lastWakeTry > 8000 && wakeTries < 6) requestWake();

    // 播放状态变化：开始播放 → 6 秒后自动隐藏顶栏；暂停 / 失联 → 立刻显示顶栏
    var pnow = isPlayingNow(v);
    if (pnow !== wasPlaying) {
      wasPlaying = pnow;
      if (entered && !sheetOpen && !solo.on) {
        if (pnow) { if (!chromeOff) armHide(); }
        else showChrome(false);
      }
    }
  }

  function isPlayingNow(v) {
    if (solo.on) return solo.playing;
    var vv = v || view;
    return !!(sync.got && sync.song && sync.playing && !(perfNow() - sync.lastMsgAt > STALE_MS));
  }

  /* ---------------- 渲染 ---------------- */
  function setMode(m) { if (app.dataset.mode !== m) app.dataset.mode = m; }

  function setHeader(name, by) {
    setTxt(songName, name || '提词器');
    setTxt(songBy, by || '');
    if (songBy.hidden !== !by) songBy.hidden = !by;
  }

  function render(v, now) {
    if (v.kind === 'idle') {
      setMode('idle');
      setHeader('提词器', '');
      renderIdle(v);
      hideGap();
    } else {
      setHeader(v.name, v.by);
      if (v.kind === 'preroll') {
        setMode('preroll');
        renderPreRoll(v);
        hideGap();
      } else {
        setMode('track');
        renderTrack(v);
        renderGap(v);
      }
    }
    renderStatus(v);
    renderFoot(v);
    if (sheetOpen && now - lastSheetAt > 450) { lastSheetAt = now; refreshSheet(); }
  }

  function renderIdle(v) {
    var k = v.idle, kicker, title, sub;
    if (k === 'connecting') {
      kicker = '提词器 · 等待联网';
      title = '正在连接同步服务…';
      sub = '请确认 iPad 已连上 Wi-Fi（有网即可，不要求和电脑在同一网络）';
    } else if (k === 'reconnecting') {
      kicker = '提词器 · 连接中断';
      title = '同步服务重连中…';
      sub = '请检查 Wi-Fi；网络恢复后会自动跟上主站';
    } else if (k === 'wait-main') {
      kicker = '提词器 · 已连接';
      title = '等待主站消息…';
      sub = '请确认电脑上的主站页面已打开并联网';
    } else {
      kicker = '主站当前 · 非唱歌环节';
      title = v.title || '其他环节';
      sub = '翻到唱歌页并点播放，提词器会自动切过去';
    }
    var key = k + '|' + title + '|' + sub;
    if (key === idleKey) return;
    idleKey = key;
    setTxt(idleKicker, kicker);
    setTxt(idleTitle, title);
    setTxt(idleSub, sub);
  }

  function renderPreRoll(v) {
    var remaining = lines.length ? lines[0][0] - (v.tt + LINE_THRESHOLD) : 0;
    var kicker, num = '', showCount = false, hint = '', showHint = false;
    if (v.playing) {
      kicker = '前奏'; showCount = true; num = String(Math.max(1, Math.ceil(remaining)));
    } else if (v.pos < 0.5) {
      kicker = '准备就绪'; showHint = true; hint = '等主站点击 ▶ 播放伴奏';
    } else {
      kicker = '已暂停'; showCount = true; num = String(Math.max(1, Math.ceil(remaining)));
    }
    var key = renderedSong + '|' + kicker + '|' + num + '|' + hint;
    if (key === prKey) return;
    prKey = key;
    setTxt(prKicker, kicker);
    if (prCount.hidden === showCount) prCount.hidden = !showCount;
    setTxt(prNum, num);
    if (prHint.hidden === showHint) prHint.hidden = !showHint;
    setTxt(prHint, hint);
    prPreview.innerHTML = '';
    var n = Math.min(lines.length, 3);
    for (var i = 0; i < n; i++) {
      var d = document.createElement('div');
      d.className = 'pv' + (i === 0 ? ' first' : '');
      d.textContent = lines[i][1];
      prPreview.appendChild(d);
    }
  }

  function renderTrack(v) {
    if (v.idx !== curIdx || forceCenter) {
      var animate = !(forceCenter || curIdx === -2 || Math.abs(v.idx - curIdx) > 3);
      for (var i = 0; i < els.length; i++) {
        var d = i - v.idx;
        setClass(els[i], 'pl' + (d === 0 ? ' now' : d === 1 ? ' next' : d < 0 ? ' past' : d <= 3 ? ' soon' : ' far'));
      }
      centerOn(v.idx, !animate);
      curIdx = v.idx;
      forceCenter = false;
    }
  }

  function renderGap(v) {
    var txt = '';
    if (v.kind === 'track' && v.playing && v.idx + 1 < lines.length) {
      var remain = lines[v.idx + 1][0] - (v.tt + LINE_THRESHOLD);
      if (remain >= GAP_NOTE_MIN) txt = '间奏 · 下一句 <b>' + Math.ceil(remain) + '</b> 秒后';
    }
    if (txt === gapKey) return;
    gapKey = txt;
    if (!txt) { gapNote.hidden = true; }
    else { gapNote.innerHTML = txt; gapNote.hidden = false; }
  }
  function hideGap() { if (gapKey !== '') { gapKey = ''; gapNote.hidden = true; } }

  function renderStatus(v) {
    var cls, txt;
    if (solo.on) { cls = 'warn'; txt = '独立模式 · 手动'; }
    else if (v.stale) { cls = 'bad'; txt = '与主站失联'; }
    else if (!sync.got) {
      if (net.state === 'online') { cls = 'warn'; txt = '等待主站…'; }
      else if (net.state === 'connecting') { cls = 'warn'; txt = '连接中…'; }
      else { cls = 'bad'; txt = '连接中断'; }
    }
    else if (!sync.song) { cls = 'warn'; txt = '等待唱歌环节'; }
    else if (v.playing) { cls = 'live'; txt = '已同步'; }
    else if (v.pos > 0.05) { cls = 'warn'; txt = '已暂停'; }
    else { cls = 'warn'; txt = '等待播放'; }

    var key = cls + '|' + txt;
    if (key !== lastBadge) { lastBadge = key; setClass(badge, cls); setTxt(badgeText, txt); }

    var showAlert = !solo.on && !!v.stale;
    if (showAlert !== alertShown) { alertShown = showAlert; alertEl.hidden = !showAlert; }
    if (showAlert && chromeOff) showChrome(false);
  }

  function renderFoot(v) {
    var frac = 0;
    if (v.kind !== 'idle' && v.dur > 0) frac = Math.max(0, Math.min(1, v.pos / v.dur));
    if (Math.abs(frac - lastFrac) > 0.0004) {
      lastFrac = frac;
      progFill.style.transform = 'scaleX(' + frac.toFixed(4) + ')';
    }
    setTxt(tCur, fmt(v.kind === 'idle' ? 0 : v.pos));
    setTxt(tDur, fmt(v.kind === 'idle' ? 0 : v.dur));
    var li = '';
    if (v.kind === 'track') li = '第 ' + (v.idx + 1) + ' / ' + lines.length + ' 句';
    else if (v.kind === 'preroll') li = '前奏';
    setTxt(lineInfo, li);
    if (solo.on) {
      setTxt(soloToggle, solo.playing ? '⏸ 暂停' : (solo.ended ? '▶ 重来' : (solo.basePos > 0.1 ? '▶ 继续' : '▶ 开始')));
    }
  }

  function refreshSheet() {
    var parts = [];
    parts.push('同步服务：' + (net.state === 'online' ? '已连接（' + hostOf(net.url) + '）'
      : net.state === 'reconnecting' ? '重连中…' : net.state === 'offline' ? '未连接' : '连接中…'));
    if (solo.on) parts.push('当前：独立模式');
    else if (!sync.got) parts.push('主站：' + (net.state === 'online' ? '等待消息' : '等待联网'));
    else if (!sync.song) parts.push('主站：' + (sync.title || '其他环节'));
    else parts.push('主站：《' + sync.name + '》' + (view.playing ? '播放中' : (view.pos > 0.05 ? '已暂停' : '未播放')));
    setTxt(sheetSync, parts.join(' ｜ '));
  }

  /* ---------------- 顶栏显隐 ---------------- */
  function showChrome(arm) {
    chromeOff = false;
    document.body.classList.remove('chrome-off');
    if (arm) armHide();
    else { clearTimeout(chromeTimer); chromeTimer = 0; }
  }
  function armHide() {
    clearTimeout(chromeTimer);
    chromeTimer = setTimeout(function tickHide() {
      if (!entered || sheetOpen) return;
      if (solo.on) return;   // 独立模式要一直能看到控制按钮，不自动隐藏
      if (isPlayingNow()) {
        chromeOff = true;
        document.body.classList.add('chrome-off');
      } else {
        chromeTimer = setTimeout(tickHide, 1500);
      }
    }, 6000);
  }
  function toggleChrome() {
    if (chromeOff) showChrome(true);
    else { chromeOff = true; document.body.classList.add('chrome-off'); clearTimeout(chromeTimer); }
  }
  document.addEventListener('click', function (e) {
    if (!entered || sheetOpen) return;
    var t = e.target;
    if (t && t.closest && t.closest('button, #sheet, #gate, a, #soloBar')) return;
    toggleChrome();
  });

  /* ---------------- 启动遮罩 / 屏幕常亮 / 全屏 ---------------- */
  var wakeLock = null, wantAwake = false, lastWakeTry = 0, wakeTries = 0;
  function setWakeTip(text, warn) {
    setTxt(wakeTip, text);
    var c = 'sheet-tip' + (warn ? ' warn' : '');
    if (wakeTip.className !== c) wakeTip.className = c;
  }
  function requestWake() {
    wantAwake = true;
    lastWakeTry = perfNow();
    wakeTries++;
    try {
      if (!('wakeLock' in navigator) || !navigator.wakeLock) {
        setWakeTip('此浏览器不支持自动常亮：请到 iPad「设置 → 显示与亮度 → 自动锁定」选「永不」。', true);
        wakeTries = 99;
        return;
      }
      navigator.wakeLock.request('screen').then(function (wl) {
        wakeLock = wl;
        wakeTries = 0;
        setWakeTip('屏幕常亮：已开启（提词期间不会自动锁屏）。', false);
        wl.addEventListener && wl.addEventListener('release', function () { if (wakeLock === wl) wakeLock = null; });
      }, function () {
        wakeLock = null;
        setWakeTip('屏幕常亮开启失败：请到 iPad「设置 → 显示与亮度 → 自动锁定」选「永不」。', true);
      });
    } catch (e) {
      wakeLock = null;
      setWakeTip('屏幕常亮开启失败：请到 iPad「设置 → 显示与亮度 → 自动锁定」选「永不」。', true);
    }
  }
  document.addEventListener('visibilitychange', function () {
    if (!document.hidden && wantAwake && !wakeLock && entered) requestWake();
  });
  function tryFullscreen() {
    try {
      var el = document.documentElement;
      var req = el.requestFullscreen || el.webkitRequestFullscreen;
      if (req && !document.fullscreenElement && !document.webkitFullscreenElement) {
        var p = req.call(el);
        if (p && p.catch) p.catch(function () {});
      }
    } catch (e) {}
  }
  gate.addEventListener('click', function () {
    if (entered) return;
    entered = true;
    gate.classList.add('out');
    setTimeout(function () { gate.hidden = true; }, 520);
    tryFullscreen();
    requestWake();
    armHide();
    sendHi();
  });

  /* ---------------- 设置面板 ---------------- */
  function openSheet() {
    if (sheetOpen) return;
    sheetOpen = true;
    sheet.hidden = false;
    refreshSheet();
    clearTimeout(chromeTimer);
    showChrome(false);
  }
  function closeSheet() {
    if (!sheetOpen) return;
    sheetOpen = false;
    sheet.hidden = true;
    armHide();
  }
  sheet.addEventListener('click', function (e) { if (e.target === sheet) closeSheet(); });
  sheetClose.addEventListener('click', closeSheet);
  btnGear.addEventListener('click', function (e) { e.stopPropagation(); openSheet(); });
  btnLead.addEventListener('click', function (e) {
    e.stopPropagation();
    var i = 0;
    for (var k = 0; k < LEADS.length; k++) if (LEADS[k] === lead) i = k;
    lead = LEADS[(i + 1) % LEADS.length];
    applyLead();
    showToast(lead <= 0 ? '提词器与大屏同步切句' : '提词器提前 ' + lead + ' 秒切句');
    armHideIfPlaying();
  });
  btnFont.addEventListener('click', function (e) {
    e.stopPropagation();
    var i = 0;
    for (var k = 0; k < FSS.length; k++) if (Math.abs(FSS[k] - fs) < 0.01) i = k;
    fs = FSS[(i + 1) % FSS.length];
    applyFs();
    showToast('字号：' + (FS_LABEL[String(fs)] || fs));
    armHideIfPlaying();
  });
  function armHideIfPlaying() {
    if (entered && !sheetOpen && isPlayingNow() && !chromeOff) armHide();
  }

  function applyLead() {
    document.documentElement.style.setProperty('--lead', String(lead));
    setTxt(btnLead, lead <= 0 ? '不提前' : '提前 ' + lead + ' 秒');
    var chips = leadChips.querySelectorAll('button');
    for (var i = 0; i < chips.length; i++) chips[i].classList.toggle('on', Number(chips[i].dataset.lead) === lead);
    try { localStorage.setItem(LS_LEAD, String(lead)); } catch (e2) {}
    sendHi();
  }
  function applyFs() {
    document.documentElement.style.setProperty('--fs', String(fs));
    var chips = fontChips.querySelectorAll('button');
    for (var i = 0; i < chips.length; i++) chips[i].classList.toggle('on', Math.abs(Number(chips[i].dataset.fs) - fs) < 0.01);
    try { localStorage.setItem(LS_FS, String(fs)); } catch (e2) {}
    forceCenter = true;
  }
  leadChips.addEventListener('click', function (e) {
    var b = e.target.closest ? e.target.closest('button[data-lead]') : null;
    if (!b) return;
    lead = Number(b.dataset.lead);
    applyLead();
    showToast(lead <= 0 ? '提词器与大屏同步切句' : '提词器提前 ' + lead + ' 秒切句');
  });
  fontChips.addEventListener('click', function (e) {
    var b = e.target.closest ? e.target.closest('button[data-fs]') : null;
    if (!b) return;
    fs = Number(b.dataset.fs);
    applyFs();
    showToast('字号：' + (FS_LABEL[String(fs)] || fs));
  });

  /* ---------------- 独立模式（备用，不联网也能用） ---------------- */
  Object.keys(LY).forEach(function (id) {
    var b = document.createElement('button');
    b.type = 'button';
    b.dataset.song = id;
    b.textContent = SONG_NAMES[id] || id;
    soloSongs.appendChild(b);
  });
  soloSongs.addEventListener('click', function (e) {
    var b = e.target.closest ? e.target.closest('button[data-song]') : null;
    if (!b) return;
    startSolo(b.dataset.song);
  });
  function startSolo(id) {
    solo.on = true; solo.song = id; solo.playing = false; solo.basePos = 0; solo.baseAt = perfNow(); solo.ended = false;
    disp = 0; forceCenter = true; renderedSong = '';
    document.body.classList.add('solo');
    soloBar.hidden = false;
    closeSheet();
    showChrome(false);
    showToast('独立模式：' + (SONG_NAMES[id] || id) + ' · 点底部「开始」');
  }
  function exitSolo() {
    solo.on = false; solo.song = ''; solo.playing = false; solo.ended = false;
    document.body.classList.remove('solo');
    soloBar.hidden = true;
    renderedSong = ''; disp = 0; lastFrac = -1;
    sync.lastMsgAt = perfNow();   // 给主站 4.5 秒宽限，避免刚退出就闪一下「失联」
    showToast('已退出独立模式');
    armHide();
  }
  soloToggle.addEventListener('click', function () {
    if (!solo.on) return;
    if (solo.playing) {
      var durs = lines.length ? lines[lines.length - 1][0] + 8 : 60;
      solo.basePos = Math.min(durs, solo.basePos + (perfNow() - solo.baseAt) / 1000);
      solo.playing = false; solo.baseAt = perfNow();
    } else {
      if (solo.ended) { solo.basePos = 0; solo.ended = false; }
      solo.baseAt = perfNow(); solo.playing = true;
    }
    showChrome(false);
  });
  soloRestart.addEventListener('click', function () {
    if (!solo.on) return;
    solo.basePos = 0; solo.baseAt = perfNow(); solo.playing = true; solo.ended = false;
    disp = 0; forceCenter = true;
  });
  soloExit.addEventListener('click', exitSolo);

  /* ---------------- 轻提示 ---------------- */
  var toastTimer = 0;
  function showToast(text) {
    setTxt(toast, text);
    toast.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { toast.hidden = true; }, 1900);
  }

  /* ---------------- 网络：订阅主站状态 ---------------- */
  function applyState(m, via) {
    if (!m || m.t !== 's' || m.room !== room) return;
    var now = perfNow();
    sync.lastMsgAt = now;
    sync.got = true;
    sync.song = typeof m.song === 'string' ? m.song : '';
    sync.name = m.name || '';
    sync.by = m.by || '';
    sync.slide = m.slide || '';
    sync.title = m.title || '';
    sync.dur = Number(m.dur) || 0;
    sync.playing = !!m.playing;
    // 主站收到 hello 后立即回复并带回 echo（我们的本机时间戳）→ 用往返时间的一半估算回程延迟
    if (via === 'mqtt' && typeof m.echo === 'number' && m.echo > 0) {
      var rtt = Date.now() - m.echo;
      if (rtt > 0 && rtt < 3000) {
        var c = Math.min(0.35, Math.max(0.02, rtt / 2000));
        comp = comp * 0.65 + c * 0.35;
      }
    }
    sync.anchorPos = Math.max(0, (Number(m.pos) || 0) + ((via === 'mqtt' && m.playing) ? comp : 0));
    sync.anchorAt = now;
  }
  function helloPayload() {
    return JSON.stringify({ t: 'hi', role: 'prompter', v: 1, room: room, lead: lead, ts: Date.now() });
  }
  function sendHi() {
    var p = helloPayload();
    if (client && client.ready) { try { client.publish(T_HELLO, p); } catch (e) {} }
    if (bc) { try { bc.postMessage(p); } catch (e) {} }
  }
  function startNet() {
    if (window.GalaMqtt && window.GalaMqtt.link) {
      link = window.GalaMqtt.link({
        urls: BROKERS,
        keepalive: 30,
        clientId: 'gala_prompter_' + Math.random().toString(36).slice(2, 10),
        onStatus: function (s) {
          net.state = s.state;
          net.url = s.url;
          if (s.state !== 'online' && client && !client.ready) client = null;
        },
        onReady: function (c) {
          client = c;
          c.subscribe(T_STATE);
          sendHi();
        },
        onMessage: function (topic, payload) {
          if (topic !== T_STATE) return;
          var m = null;
          try { m = JSON.parse(payload); } catch (e) { return; }
          applyState(m, 'mqtt');
        }
      });
    }
    try {
      if (typeof BroadcastChannel === 'function') {
        bc = new BroadcastChannel('gala-prompter-' + room);
        bc.onmessage = function (ev) {
          var m = null;
          try { m = JSON.parse(ev.data); } catch (e) { return; }
          if (m && m.t === 's') applyState(m, 'bc');
        };
      }
    } catch (e) { bc = null; }
  }

  /* ---------------- 初始化 ---------------- */
  sheetRoom.textContent = room;
  setWakeTip('小提示：若 iPad 会自动锁屏，请到「设置 → 显示与亮度 → 自动锁定」选「永不」。', false);
  startNet();
  applyFs();
  applyLead();
  setInterval(sendHi, HI_MS);
  requestAnimationFrame(frame);

  /* ---------------- 调试 / 测试接口 ---------------- */
  window.GalaPrompter = {
    room: room,
    getDebug: function () {
      var now = perfNow();
      return {
        mode: solo.on ? 'solo' : 'sync',
        kind: view.kind, idle: view.idle || '',
        song: renderedSong || sync.song,
        idx: curIdx, total: lines.length,
        pos: +(view.pos || 0).toFixed(3), tt: +(view.tt || 0).toFixed(3),
        lead: lead, fs: fs, comp: +comp.toFixed(3),
        playing: !!view.playing, stale: !!view.stale, got: sync.got,
        net: net.state, netUrl: net.url,
        msgAgeMs: sync.got ? Math.round(now - sync.lastMsgAt) : -1,
        badge: badgeText.textContent,
        transform: track.style.transform,
        entered: entered, chromeOff: chromeOff, sheetOpen: sheetOpen,
        gateHidden: gate.hidden, mode_: app.dataset.mode
      };
    }
  };
})();
