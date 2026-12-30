/* ============================================================
   高三（10）班 · 2027 元旦联欢会 —— 流程主持台脚本
   ============================================================ */
(function () {
  'use strict';

  const STAGE_W = 1280;
  const STAGE_H = 720;

  const stage = document.getElementById('stage');
  const slides = Array.from(document.querySelectorAll('.slide'));
  const total = slides.length;

  const btnPrev = document.getElementById('btn-prev');
  const btnNext = document.getElementById('btn-next');
  const btnDir = document.getElementById('btn-dir');
  const btnExit = document.getElementById('btn-exit');
  const btnFs = document.getElementById('btn-fs');
  const pageNum = document.getElementById('page-num');
  const progressFill = document.getElementById('progress-fill');
  const dirEl = document.getElementById('dir');
  const dirGrid = document.getElementById('dir-grid');
  const dirClose = document.getElementById('dir-close');

  let cur = 0;
  let leaveTimer = null;
  let dirOpen = false;
  let gameName = null;      // 当前打开的游戏：'guess' | 'photo' | null
  let gameSlide = null;

  /* ---------------- 舞台缩放 ---------------- */
  function fitStage() {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const scale = Math.min(vw / STAGE_W, vh / STAGE_H);
    stage.style.transform = 'translate(-50%, -50%) scale(' + scale + ')';
  }
  window.addEventListener('resize', fitStage);
  window.addEventListener('orientationchange', fitStage);
  if (window.visualViewport) window.visualViewport.addEventListener('resize', fitStage);
  fitStage();

  /* ---------------- 目录生成 ---------------- */
  const counter = { song: 0, game: 0 };
  slides.forEach(function (s) {
    if (s.dataset.dir === '0') return;
    const type = s.dataset.type;
    let icon = '';
    if (type === 'song') { counter.song += 1; icon = String(counter.song).padStart(2, '0'); }
    else if (type === 'game') { counter.game += 1; icon = String(counter.game).padStart(2, '0'); }
    else if (type === 'opening') icon = '始';
    else if (type === 'ending') icon = '终';
    else if (type === 'magic') icon = '魔';

    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'dir-item';
    b.dataset.go = s.dataset.id;
    b.dataset.type = type;
    b.innerHTML =
      '<span class="dir-icon">' + icon + '</span>' +
      '<span class="dir-info"><span class="dir-name"></span><span class="dir-meta"></span></span>' +
      '<span class="dir-kind"></span>';
    b.querySelector('.dir-name').textContent = s.dataset.title || '';
    b.querySelector('.dir-meta').textContent = s.dataset.meta || '';
    b.querySelector('.dir-kind').textContent = s.dataset.kind || '';
    b.addEventListener('click', function () {
      closeDir();
      goToId(s.dataset.id);
    });
    dirGrid.appendChild(b);
  });

  function markDirCurrent() {
    const id = slides[cur].dataset.id;
    dirGrid.querySelectorAll('.dir-item').forEach(function (el) {
      el.classList.toggle('current', el.dataset.go === id);
    });
  }

  /* ---------------- 目录开关 ---------------- */
  function openDir() {
    if (dirOpen) return;
    dirOpen = true;
    markDirCurrent();
    dirEl.hidden = false;
    dirGrid.scrollTop = 0;
  }
  function closeDir() {
    if (!dirOpen) return;
    dirOpen = false;
    dirEl.hidden = true;
  }
  btnDir.addEventListener('click', openDir);
  dirClose.addEventListener('click', closeDir);
  dirEl.addEventListener('click', function (e) {
    if (e.target === dirEl) closeDir();
  });

  /* ---------------- 音频 ---------------- */
  function fmt(sec) {
    if (!isFinite(sec) || sec < 0) return '--:--';
    const s = Math.round(sec);
    return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
  }

  // ---------- 音源与分片下载 ----------
  // GitHub Pages 对大文件单连接限速（实测每连接只有几十 KB/s），但支持 Range 分段请求。
  // 线上（http/https）改为：把整首伴奏切成 512KB 分片、最多 6 路并发拉取，拼成 Blob 后本地播放，
  // 整首下完即秒开、拖进度不再卡；其余歌曲在后台用 2 路连接排队预取；下过的歌存进浏览器缓存，下次直接秒开。
  // 离线/本地直接打开（file://）不走这套，直接用本地文件；线上若分片失败会自动退回 <audio> 直连流播放。
  const SRC_ROOTS = {
    local: '',
    gcore: 'https://gcore.jsdelivr.net/gh/imz-a/gala-2027@main/',
    jsdelivr: 'https://cdn.jsdelivr.net/gh/imz-a/gala-2027@main/',
    ghproxy: 'https://gh-proxy.com/https://raw.githubusercontent.com/imz-a/gala-2027/main/',
    raw: 'https://raw.githubusercontent.com/imz-a/gala-2027/main/'
  };
  const CORS_KEYS = ['local', 'gcore', 'jsdelivr', 'ghproxy', 'raw'];
  const PROBE_FILE = 'assets/audio/suyan.mp3';
  const onGhPages = /(^|\.)github\.io$/.test(location.hostname);
  let sourceOrder = CORS_KEYS.slice();

  const CAN_CHUNK = (location.protocol === 'http:' || location.protocol === 'https:') &&
    typeof fetch === 'function' && typeof Blob === 'function' &&
    typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function' &&
    typeof AbortController === 'function';
  const CHUNK = 512 * 1024;
  const ACTIVE_CONNS = 6;      // 当前歌曲最多同时开 6 个分片请求
  const BG_CONNS = 2;          // 后台预取最多用 2 个连接，避免抢带宽
  const AUDIO_CACHE = 'gala-audio-v1';   // 替换 mp3 文件后把这个名字改一下（如 v2）即可刷新浏览器缓存
  const CACHE_ENABLED = CAN_CHUNK && typeof caches !== 'undefined' && window.isSecureContext;
  const SONG_JOBS = {};
  let prefetchPaused = false;   // 进入嵌入小游戏时暂停后台伴奏下载，把带宽让给游戏音频
  let currentSongFile = null;
  let activePlayer = null;
  let defaultSongFile = null;

  function probeOne(key, timeoutMs) {
    return new Promise(function (resolve) {
      if (typeof fetch !== 'function') { resolve({ key: key, ok: false, ms: 1e9 }); return; }
      const ctrl = ('AbortController' in window) ? new AbortController() : null;
      const t0 = performance.now();
      let done = false;
      function finish(ok) { if (done) return; done = true; clearTimeout(timer); resolve({ key: key, ok: ok, ms: ok ? performance.now() - t0 : 1e9 }); }
      const timer = setTimeout(function () { if (ctrl) ctrl.abort(); finish(false); }, timeoutMs);
      fetch(SRC_ROOTS[key] + PROBE_FILE, { headers: { Range: 'bytes=0-65535' }, cache: 'no-store', signal: ctrl ? ctrl.signal : undefined })
        .then(function (r) { if (!r.ok) throw new Error('http'); return r.arrayBuffer(); })
        .then(function () { finish(true); })
        .catch(function () { finish(false); });
    });
  }

  function pickSource(tried) {
    for (let i = 0; i < sourceOrder.length; i++) {
      const k = sourceOrder[i];
      if (SRC_ROOTS[k] !== undefined && !tried[k]) return k;
    }
    return null;
  }

  function removeReq(job, rec) {
    const i = job.reqs.indexOf(rec);
    if (i >= 0) job.reqs.splice(i, 1);
  }

  function cacheKeyOf(file) {
    try { return new URL(file, location.href).href; } catch (e) { return null; }
  }

  function notifyProgress(job) {
    if (!job.total) return;
    const p = Math.min(1, job.loaded / job.total);
    job.cbs.forEach(function (c) { if (c.progress) c.progress(p); });
  }

  function completeJobWithBlob(job, blob) {
    if (job.done || job.failed) return;
    try { job.objectUrl = URL.createObjectURL(blob); }
    catch (e) { failJob(job); return; }
    job.done = true;
    job.chunks = null;
    job.total = blob.size;
    job.loaded = blob.size;
    const cbs = job.cbs; job.cbs = [];
    cbs.forEach(function (c) { if (c.ready) c.ready(job.objectUrl); });
    pump();
  }

  function saveToCache(file, blob) {
    if (!CACHE_ENABLED) return;
    try {
      const key = cacheKeyOf(file);
      if (!key) return;
      caches.open(AUDIO_CACHE).then(function (c) {
        return c.put(key, new Response(blob, { headers: { 'Content-Type': 'audio/mpeg' } }));
      }).catch(function () {});
    } catch (e) {}
  }

  function finishJob(job) {
    if (job.done || job.failed) return;
    let blob;
    try { blob = new Blob(job.chunks, { type: 'audio/mpeg' }); }
    catch (e) { failJob(job); return; }
    completeJobWithBlob(job, blob);
    saveToCache(job.file, blob);
  }

  function failJob(job) {
    if (job.done || job.failed) return;
    job.failed = true;
    job.chunks = null;
    (job.reqs || []).slice().forEach(function (r) { try { r.ctrl.abort(); } catch (e) {} });
    job.reqs = [];
    const cbs = job.cbs; job.cbs = [];
    cbs.forEach(function (c) { if (c.fail) c.fail(); });
    pump();
  }

  function startJob(job) {
    if (job.started || job.done || job.failed) return;
    job.started = true;
    if (!CACHE_ENABLED) { tryInit(job, {}); return; }
    let fell = false;
    function fallback() {
      if (fell || job.done || job.failed) return;
      fell = true;
      tryInit(job, {});
    }
    try {
      caches.open(AUDIO_CACHE)
        .then(function (c) { return c.match(cacheKeyOf(job.file)); })
        .then(function (resp) {
          if (!resp) { fallback(); return null; }
          return resp.blob().then(function (b) {
            if (job.done || job.failed) return;
            completeJobWithBlob(job, b);
          });
        })
        .catch(fallback);
    } catch (e) { fallback(); }
  }

  function tryInit(job, tried) {
    const key = pickSource(tried);
    if (!key) { failJob(job); return; }
    tried[key] = true;
    const ctrl = new AbortController();
    const rec = { idx: -1, key: key, ctrl: ctrl };
    job.reqs.push(rec);
    const timer = setTimeout(function () { try { ctrl.abort(); } catch (e) {} }, 9000);
    fetch(SRC_ROOTS[key] + job.file, { headers: { Range: 'bytes=0-1' }, signal: ctrl.signal })
      .then(function (r) {
        if (r.status === 206) {
          const m = /\/(\d+)\s*$/.exec(r.headers.get('content-range') || '');
          const total = m ? parseInt(m[1], 10) : 0;
          return r.arrayBuffer().then(function () { return { total: total, whole: null }; });
        }
        if (r.status === 200) {
          return r.arrayBuffer().then(function (buf) { return { total: buf.byteLength, whole: buf }; });
        }
        throw new Error('http ' + r.status);
      })
      .then(function (res) {
        clearTimeout(timer);
        removeReq(job, rec);
        if (job.done || job.failed) return;
        const total = res.total;
        if (!total || !isFinite(total) || total < 1024) throw new Error('bad total');
        if (res.whole) {
          const blob = new Blob([res.whole], { type: 'audio/mpeg' });
          completeJobWithBlob(job, blob);
          saveToCache(job.file, blob);
          return;
        }
        job.total = total;
        job.chunkCount = Math.ceil(total / CHUNK);
        job.chunks = new Array(job.chunkCount);
        job.loaded = 0;
        notifyProgress(job);
        pump();
      })
      .catch(function () {
        clearTimeout(timer);
        removeReq(job, rec);
        if (job.done || job.failed) return;
        tryInit(job, tried);
      });
  }

  function dispatchChunk(job, idx, tried, round) {
    if (job.done || job.failed) return;
    tried = tried || {};
    round = round || 0;
    const key = pickSource(tried);
    if (!key) {
      if (round < 1) {
        setTimeout(function () { if (!job.done && !job.failed) dispatchChunk(job, idx, {}, round + 1); }, 700);
      } else {
        failJob(job);
      }
      return;
    }
    tried[key] = true;
    const start = idx * CHUNK;
    const end = Math.min(job.total - 1, start + CHUNK - 1);
    const need = end - start + 1;
    const ctrl = new AbortController();
    const rec = { idx: idx, key: key, ctrl: ctrl };
    job.inflight[idx] = true;
    job.reqs.push(rec);
    const timer = setTimeout(function () { try { ctrl.abort(); } catch (e) {} }, 20000);
    fetch(SRC_ROOTS[key] + job.file, { headers: { Range: 'bytes=' + start + '-' + end }, signal: ctrl.signal })
      .then(function (r) {
        if (r.status === 206 || r.status === 200) return r.arrayBuffer();
        throw new Error('http ' + r.status);
      })
      .then(function (buf) {
        clearTimeout(timer);
        removeReq(job, rec);
        if (job.done || job.failed) return;
        const bytes = new Uint8Array(buf);
        if (bytes.byteLength !== need) throw new Error('size');
        job.inflight[idx] = false;
        job.chunks[idx] = bytes;
        job.loaded += need;
        notifyProgress(job);
        if (job.loaded >= job.total) finishJob(job);
        else pump();
      })
      .catch(function () {
        clearTimeout(timer);
        removeReq(job, rec);
        if (job.done || job.failed) return;
        job.inflight[idx] = false;
        if (prefetchPaused) return;   // 游戏进行中：先不重试，退出游戏后 resume 再继续
        dispatchChunk(job, idx, tried, round);
        pump();
      });
  }

  function pump() {
    if (!CAN_CHUNK || prefetchPaused) return;
    const activeKey = currentSongFile || defaultSongFile;
    const active = activeKey && SONG_JOBS[activeKey] ? SONG_JOBS[activeKey] : null;
    if (active && active.chunks && !active.done && !active.failed) {
      for (let i = 0; i < active.chunkCount; i++) {
        if (active.reqs.length >= ACTIVE_CONNS) break;
        if (active.chunks[i] || active.inflight[i]) continue;
        dispatchChunk(active, i);
      }
    }
    let bg = 0;
    Object.keys(SONG_JOBS).forEach(function (k) {
      const j = SONG_JOBS[k];
      if (j !== active) bg += j.reqs.length;
    });
    let budget = BG_CONNS - bg;
    if (budget <= 0) return;
    Object.keys(SONG_JOBS).forEach(function (k) {
      const j = SONG_JOBS[k];
      if (budget <= 0 || j === active || j.done || j.failed || !j.chunks) return;
      for (let i = 0; i < j.chunkCount && budget > 0; i++) {
        if (j.chunks[i] || j.inflight[i]) continue;
        dispatchChunk(j, i);
        budget -= 1;
      }
    });
  }

  function pauseSongPrefetch() {
    prefetchPaused = true;
    Object.keys(SONG_JOBS).forEach(function (k) {
      const j = SONG_JOBS[k];
      (j.reqs || []).slice().forEach(function (rec) {
        if (rec.idx >= 0) { try { rec.ctrl.abort(); } catch (e) {} }
      });
    });
  }

  function resumeSongPrefetch() {
    if (!prefetchPaused) return;
    prefetchPaused = false;
    pump();
  }

  function rebalance() {
    const best = sourceOrder[0];
    if (!best || best === 'local') { pump(); return; }
    Object.keys(SONG_JOBS).forEach(function (k) {
      const j = SONG_JOBS[k];
      (j.reqs || []).slice().forEach(function (rec) {
        if (rec.idx >= 0 && rec.key !== best) {
          try { rec.ctrl.abort(); } catch (e) {}
        }
      });
    });
    pump();
  }

  function ensureSong(file, cb) {
    if (!file) return null;
    let job = SONG_JOBS[file];
    if (!job) {
      job = SONG_JOBS[file] = {
        file: file, total: 0, chunkCount: 0, chunks: null, loaded: 0,
        done: false, failed: false, started: false, objectUrl: '',
        cbs: [], reqs: [], inflight: {}
      };
    }
    if (job.done) {
      if (cb && cb.ready) cb.ready(job.objectUrl);
      return job;
    }
    if (job.failed) {
      if (cb && cb.fail) cb.fail();
      return job;
    }
    if (cb && job.cbs.indexOf(cb) === -1) job.cbs.push(cb);
    if (!job.started) startJob(job);
    if (cb && cb.progress && job.total) cb.progress(Math.min(1, job.loaded / job.total));
    return job;
  }

  /* ---------------- 滚动歌词 ---------------- */
  const LYRIC_DATA = window.GALA_LYRICS || {};
  let lyricsOn = true;
  try { lyricsOn = localStorage.getItem('gala_lyrics') !== '0'; } catch (e) {}
  const lyricCtrls = {};

  document.querySelectorAll('.slide.song').forEach(function (slide) {
    const id = slide.dataset.id;
    const data = LYRIC_DATA[id];
    const box = slide.querySelector('.lyrics');
    const track = slide.querySelector('.lyrics-track');
    const toggle = slide.querySelector('.lyric-toggle');
    if (!box || !track || !data || !data.lines || !data.lines.length) {
      if (toggle) toggle.style.display = 'none';
      return;
    }
    const lines = data.lines;
    const els = [];
    lines.forEach(function (pair) {
      const el = document.createElement('div');
      el.className = 'lyr';
      el.textContent = pair[1];
      el.addEventListener('click', function () {
        const a = slide.querySelector('audio');
        if (a && isFinite(a.duration)) {
          try { a.currentTime = pair[0] + 0.05; } catch (e) {}
        }
      });
      track.appendChild(el);
      els.push(el);
    });

    let current = -2;
    function center(i, instant) {
      const el = els[i];
      if (!el) return;
      const vh = box.clientHeight || 160;
      let y = el.offsetTop + el.offsetHeight / 2 - vh / 2;
      const maxY = track.scrollHeight - vh;
      if (y > maxY) y = maxY;
      if (y < 0) y = 0;
      if (instant) track.style.transition = 'none';
      track.style.transform = 'translate3d(0,' + (-Math.round(y)) + 'px,0)';
      if (instant) requestAnimationFrame(function () { track.style.transition = ''; });
    }
    function update(t) {
      if (!lyricsOn) return;
      let idx = 0;
      for (let i = 0; i < lines.length; i++) {
        if (t + 0.15 >= lines[i][0]) idx = i;
        else break;
      }
      if (idx === current) return;
      current = idx;
      for (let i = 0; i < els.length; i++) {
        els[i].classList.toggle('current', i === idx);
        els[i].classList.toggle('near', Math.abs(i - idx) === 1);
      }
      center(idx, false);
    }
    function reset() {
      current = -2;
      const a = slide.querySelector('audio');
      update(a ? (a.currentTime || 0) : 0);
    }
    toggle.addEventListener('click', function () {
      lyricsOn = !lyricsOn;
      try { localStorage.setItem('gala_lyrics', lyricsOn ? '1' : '0'); } catch (e) {}
      applyLyricMode();
    });
    lyricCtrls[id] = { update: update, reset: reset, box: box, toggle: toggle };
  });

  function applyLyricMode() {
    document.querySelectorAll('.slide.song').forEach(function (slide) {
      const c = lyricCtrls[slide.dataset.id];
      if (!c) return;
      slide.classList.toggle('show-lyrics', lyricsOn);
      c.box.hidden = !lyricsOn;
      c.toggle.setAttribute('aria-pressed', lyricsOn ? 'true' : 'false');
      c.toggle.title = lyricsOn ? '隐藏滚动歌词' : '显示滚动歌词';
    });
    requestAnimationFrame(function () {
      if (!lyricsOn) return;
      Object.keys(lyricCtrls).forEach(function (id) { lyricCtrls[id].reset(); });
    });
  }
  applyLyricMode();

  const players = Array.from(document.querySelectorAll('.player'));
  defaultSongFile = players.length ? players[0].querySelector('audio').getAttribute('src') : null;

  function setActivePlayer(p) {
    activePlayer = p || null;
    currentSongFile = p && p._file ? p._file : null;
    if (p && p._ensure) p._ensure();
    pump();
  }

  players.forEach(function (player) {
    const audio = player.querySelector('audio');
    const seek = player.querySelector('.seek');
    const curEl = player.querySelector('.t-cur');
    const durEl = player.querySelector('.t-dur');
    const playBtn = player.querySelector('.play-btn');
    const replayBtn = player.querySelector('.replay-btn');
    const file = audio.getAttribute('data-src') || audio.getAttribute('src');
    player._file = file;
    const slideEl = player.closest('.slide');
    const lc = slideEl && lyricCtrls[slideEl.dataset.id] ? lyricCtrls[slideEl.dataset.id] : null;
    let seeking = false;
    let tried = { local: true };   // 直连回退模式用：HTML 初始 src 就是本地相对路径
    let currentKey = 'local';
    let watchdog = 0;
    let wantPlay = false;          // 用户希望正在播放（缓冲完成 / 换源后要续播）
    let blobMode = CAN_CHUNK;
    let blobReady = false;
    let jobCb = null;

    // 缓冲进度提示（显示在播放器标题行里）
    const note = document.createElement('span');
    note.className = 'buf-note';
    note.hidden = true;
    const topRow = player.querySelector('.player-top');
    if (topRow) topRow.insertBefore(note, topRow.querySelector('.player-time'));

    function showNote(text) { note.textContent = text; note.hidden = false; }
    function hideNote() { note.hidden = true; note.textContent = ''; }

    function clearWatchdog() {
      if (watchdog) { clearTimeout(watchdog); watchdog = 0; }
    }
    function hasUntried() {
      return sourceOrder.some(function (k) { return !tried[k]; });
    }
    function armWatchdog(ms) {
      if (blobMode) return;
      clearWatchdog();
      watchdog = setTimeout(function () {
        watchdog = 0;
        if (audio.readyState >= 3) return;
        if (audio.currentTime > 0.05) return;
        nextSource();
      }, ms);
    }
    function loadKey(key, resume) {
      if (blobMode) return;
      clearWatchdog();
      currentKey = key;
      tried[key] = true;
      audio.src = SRC_ROOTS[key] + file;
      try { audio.load(); } catch (e) {}
      if (resume) {
        wantPlay = true;
        const p = audio.play();
        if (p && p.catch) p.catch(function () { wantPlay = false; });
      }
      armWatchdog(resume ? 7000 : 5000);
    }
    function nextSource() {
      if (blobMode) return;
      clearWatchdog();
      for (let i = 0; i < sourceOrder.length; i++) {
        const k = sourceOrder[i];
        if (!tried[k]) { loadKey(k, wantPlay); return; }
      }
    }

    /* ---- 分片加载回调（线上模式） ---- */
    function onJobProgress(p) {
      if (!blobMode || blobReady || !wantPlay) return;
      player.classList.add('buffering');
      showNote('正在缓冲 ' + Math.round(p * 100) + '%');
    }
    function onJobReady(url) {
      if (!blobMode) return;
      blobReady = true;
      player.classList.remove('buffering');
      hideNote();
      if (audio.getAttribute('src') !== url) {
        audio.preload = 'auto';
        audio.src = url;
        try { audio.load(); } catch (e) {}
      }
      if (wantPlay) {
        const p = audio.play();
        if (p && p.catch) p.catch(function () { wantPlay = false; player.classList.remove('playing'); });
      }
    }
    function onJobFail() {
      if (!blobMode) return;
      blobMode = false;
      blobReady = false;
      player.classList.remove('buffering');
      hideNote();
      tried = {};
      loadKey('local', wantPlay);
    }
    function ensureLoad() {
      if (!blobMode) return;
      if (!jobCb) jobCb = { progress: onJobProgress, ready: onJobReady, fail: onJobFail };
      ensureSong(file, jobCb);
    }

    if (blobMode) {
      // 线上不让 <audio> 自己去连 GitHub Pages（单连接太慢），改为等分片下载完成后的 Blob
      audio.preload = 'none';
    } else {
      // 离线/本地打开：直接用本地文件
      audio.preload = 'auto';
      audio.src = file;
      try { audio.load(); } catch (e) {}
    }

    audio.addEventListener('canplay', clearWatchdog);
    audio.addEventListener('loadeddata', clearWatchdog);

    function syncDur() {
      if (isFinite(audio.duration) && audio.duration > 0) {
        durEl.textContent = fmt(audio.duration);
      }
    }
    function paint() {
      const d = audio.duration;
      const ratio = (isFinite(d) && d > 0) ? Math.min(1, audio.currentTime / d) : 0;
      const p = (ratio * 1000);
      seek.value = String(Math.round(p));
      seek.style.setProperty('--p', (ratio * 100).toFixed(2) + '%');
      curEl.textContent = fmt(audio.currentTime);
    }
    function resetPlayer() {
      clearWatchdog();
      wantPlay = false;
      audio.pause();
      try { audio.currentTime = 0; } catch (e) {}
      player.classList.remove('playing', 'buffering');
      hideNote();
      seek.value = '0';
      seek.style.setProperty('--p', '0%');
      curEl.textContent = '0:00';
      if (lc) lc.update(0);
    }

    audio.addEventListener('loadedmetadata', function () {
      syncDur();
      paint();
      if (lc) lc.update(audio.currentTime || 0);
    });
    if (audio.readyState >= 1) { syncDur(); paint(); }

    audio.addEventListener('play', function () {
      // 同一时间只放一个伴奏
      document.querySelectorAll('audio').forEach(function (a) {
        if (a !== audio && !a.paused) a.pause();
      });
      player.classList.add('playing');
    });
    audio.addEventListener('pause', function () {
      player.classList.remove('playing');
    });
    audio.addEventListener('ended', function () {
      wantPlay = false;
      player.classList.remove('playing');
      try { audio.currentTime = 0; } catch (e) {}
      paint();
      if (lc) lc.update(0);
    });
    audio.addEventListener('timeupdate', function () {
      if (!seeking) {
        paint();
        if (lc) lc.update(audio.currentTime);
      }
    });
    audio.addEventListener('durationchange', syncDur);
    audio.addEventListener('error', function () {
      if (blobMode) {
        if (blobReady) onJobFail();
        return;
      }
      if (audio.currentTime < 0.05 && hasUntried()) {
        nextSource();
      } else if (!hasUntried()) {
        durEl.textContent = '--:--';
      }
    });

    playBtn.addEventListener('click', function () {
      if (blobMode && !blobReady) {
        if (wantPlay) {          // 正在等缓冲，再点一下取消
          wantPlay = false;
          player.classList.remove('buffering');
          hideNote();
        } else {
          wantPlay = true;
          player.classList.add('buffering');
          showNote('正在缓冲…');
          ensureLoad();
        }
        return;
      }
      if (audio.paused) {
        wantPlay = true;
        syncDur();
        const p = audio.play();
        if (p && p.catch) p.catch(function () { wantPlay = false; player.classList.remove('playing'); });
        if (!blobMode && audio.readyState < 3) armWatchdog(6000);
      } else {
        wantPlay = false;
        audio.pause();
      }
    });
    replayBtn.addEventListener('click', function () {
      wantPlay = true;
      if (blobMode && !blobReady) {
        player.classList.add('buffering');
        showNote('正在缓冲…');
        ensureLoad();
        return;
      }
      try { audio.currentTime = 0; } catch (e) {}
      paint();
      syncDur();
      const p = audio.play();
      if (p && p.catch) p.catch(function () { wantPlay = false; });
      if (!blobMode && audio.readyState < 3) armWatchdog(6000);
    });
    seek.addEventListener('pointerdown', function () { seeking = true; });
    seek.addEventListener('input', function () {
      const d = audio.duration;
      if (isFinite(d) && d > 0) {
        audio.currentTime = (Number(seek.value) / 1000) * d;
        seek.style.setProperty('--p', ((Number(seek.value) / 1000) * 100).toFixed(2) + '%');
        curEl.textContent = fmt(audio.currentTime);
        if (lc) lc.update(audio.currentTime);
      }
    });
    function endSeek() { seeking = false; }
    seek.addEventListener('pointerup', endSeek);
    seek.addEventListener('pointercancel', endSeek);
    seek.addEventListener('change', endSeek);
    seek.addEventListener('touchend', endSeek);

    player._reset = resetPlayer;
    player._arm = armWatchdog;
    player._ensure = ensureLoad;
  });

  // 只在 GitHub Pages 线上访问时分片与测速；本地/离线直接用本地文件
  if (onGhPages && CAN_CHUNK) {
    Promise.all(CORS_KEYS.map(function (k) { return probeOne(k, 4000); })).then(function (res) {
      const ok = res.filter(function (r) { return r.ok; })
        .sort(function (a, b) { return a.ms - b.ms; })
        .map(function (r) { return r.key; });
      const bad = res.filter(function (r) { return !r.ok; }).map(function (r) { return r.key; });
      if (ok.length) sourceOrder = ok.concat(bad);
      rebalance();
    }).catch(function () {});
  }

  function pauseAllAudio(reset) {
    players.forEach(function (p) {
      if (reset && p._reset) p._reset();
      else {
        const a = p.querySelector('audio');
        if (a && !a.paused) a.pause();
      }
    });
  }

  /* ---------------- 嵌入游戏 ---------------- */
  // 统一走 warmFrame：可以提前在后台把游戏页加载好，进入环节时秒开、没有切页感
  function warmFrame(layer, frame) {
    const gen = (frame._gen = (frame._gen || 0) + 1);
    frame.dataset.loaded = '1';
    layer.classList.remove('ready');
    frame.addEventListener('load', function () {
      if (frame._gen === gen) layer.classList.add('ready');
    }, { once: true });
    frame.src = frame.dataset.src;
    // 兜底：网络慢时最多等 12 秒后直接显示
    setTimeout(function () {
      if (frame._gen === gen && frame.dataset.loaded) layer.classList.add('ready');
    }, 12000);
  }

  function openGame(name) {
    const slide = slides.find(function (s) { return s.dataset.id === name; });
    if (!slide) return;
    const layer = slide.querySelector('.game-layer');
    const frame = layer.querySelector('.game-frame');
    pauseAllAudio(true);
    pauseSongPrefetch();
    if (!frame.dataset.loaded) {
      warmFrame(layer, frame);
    } else if (layer.classList.contains('ready')) {
      layer.classList.add('ready');
    }
    slide.classList.add('in-game');
    stage.classList.add('game-mode');
    gameName = name;
    gameSlide = slide;
  }

  function closeGame(reset) {
    if (!gameName) return;
    if (gameSlide) {
      gameSlide.classList.remove('in-game');
      const layer = gameSlide.querySelector('.game-layer');
      if (reset && gameName === 'guess') {
        // 猜歌站用 Audio 对象播放，离开时重置 iframe 以确保声音立刻停止
        const frame = layer.querySelector('.game-frame');
        frame._gen = (frame._gen || 0) + 1;
        frame.src = 'about:blank';
        delete frame.dataset.loaded;
        layer.classList.remove('ready');
      }
    }
    stage.classList.remove('game-mode');
    gameName = null;
    gameSlide = null;
    resumeSongPrefetch();
  }

  // 页面空闲后在后台预加载两个小游戏（字库、示例照片、曲库页面），轮到环节时秒进
  function warmGames() {
    document.querySelectorAll('.game-layer').forEach(function (layer) {
      const frame = layer.querySelector('.game-frame');
      if (frame && !frame.dataset.loaded && frame.dataset.src) warmFrame(layer, frame);
    });
  }
  if (window.requestIdleCallback) requestIdleCallback(warmGames, { timeout: 2500 });
  else setTimeout(warmGames, 1500);

  document.querySelectorAll('[data-open-game]').forEach(function (btn) {
    btn.addEventListener('click', function () {
      openGame(btn.dataset.openGame);
    });
  });
  btnExit.addEventListener('click', function () {
    closeGame(true);
  });

  /* ---------------- 翻页 ---------------- */
  function updateChrome() {
    const s = slides[cur];
    pageNum.textContent = (cur + 1) + ' / ' + total;
    progressFill.style.width = (((cur + 1) / total) * 100) + '%';
    btnPrev.disabled = cur === 0;
    btnNext.disabled = cur === total - 1;
    if (history.replaceState) {
      const hash = s.dataset.id === 'cover' ? location.pathname + location.search : '#' + s.dataset.id;
      history.replaceState(null, '', hash);
    }
    document.title = (s.dataset.title ? s.dataset.title + ' · ' : '') + '高三（10）班 · 2027 元旦联欢会';
  }

  function preloadSlideAudio(s) {
    if (CAN_CHUNK) return;   // 线上走分片预热（warmSongs / setActivePlayer），不再让 <audio> 直连下载
    s.querySelectorAll('audio').forEach(function (a) {
      const pl = a.closest('.player');
      if (a.preload !== 'auto') {
        a.preload = 'auto';
        try { a.load(); } catch (e) {}
      }
      if (pl && pl._arm && a.readyState < 3) pl._arm(4500);
    });
  }

  // 离线/直连模式：提前把「下一首要唱的歌」的 <audio> 缓冲上
  function preloadUpcomingSong(fromIndex) {
    if (CAN_CHUNK) return;
    for (let i = fromIndex + 1; i < slides.length; i++) {
      if (slides[i].querySelector('.player audio')) {
        preloadSlideAudio(slides[i]);
        return;
      }
    }
  }

  // 线上：把所有歌曲排进后台预取队列（2 路连接），当前页那首会被提到 6 路优先下载
  function warmSongs() {
    if (!CAN_CHUNK) return;
    players.forEach(function (p) {
      if (p._file) ensureSong(p._file, null);
    });
  }

  function goTo(newIndex, dir) {
    if (newIndex < 0 || newIndex >= total || newIndex === cur) return;
    if (gameName) closeGame(true);
    pauseAllAudio(true);

    const old = slides[cur];
    const next = slides[newIndex];
    if (dir === undefined) dir = newIndex > cur ? 1 : -1;

    if (leaveTimer) clearTimeout(leaveTimer);
    slides.forEach(function (s) {
      if (s !== next) s.classList.remove('leave-left', 'leave-right', 'pre-left', 'pre-right');
    });

    old.classList.remove('active');
    old.classList.add(dir > 0 ? 'leave-left' : 'leave-right');
    leaveTimer = setTimeout(function () {
      old.classList.remove('leave-left', 'leave-right');
    }, 640);

    next.classList.add(dir > 0 ? 'pre-right' : 'pre-left');
    // 重置内层动画，保证每次进入都重播
    next.classList.remove('active');
    void next.offsetWidth;
    next.classList.add('active');
    requestAnimationFrame(function () {
      requestAnimationFrame(function () {
        next.classList.remove('pre-right', 'pre-left');
      });
    });

    cur = newIndex;
    updateChrome();
    setActivePlayer(next.querySelector('.player'));
    preloadSlideAudio(next);
    preloadUpcomingSong(newIndex);
  }

  function goToId(id) {
    const idx = slides.findIndex(function (s) { return s.dataset.id === id; });
    if (idx < 0) return;
    if (idx === cur) {
      // 若当前在游戏内，先退出
      if (gameName) closeGame(true);
      return;
    }
    goTo(idx);
  }

  btnPrev.addEventListener('click', function () { goTo(cur - 1); });
  btnNext.addEventListener('click', function () {
    if (gameName) closeGame(true);
    goTo(cur + 1);
  });

  document.querySelectorAll('[data-go]').forEach(function (el) {
    el.addEventListener('click', function (e) {
      e.preventDefault();
      const id = el.dataset.go;
      if (dirOpen) closeDir();
      goToId(id);
    });
  });
  document.querySelectorAll('[data-action="dir"]').forEach(function (el) {
    el.addEventListener('click', openDir);
  });

  /* ---------------- 手势：触屏滑动 / 鼠标拖拽 ---------------- */
  const NO_SWIPE = 'button, a, input, textarea, select, iframe, audio, .game-layer, #dir, #dock, #topbar, .player, .seek';
  let tracking = false;
  let sx = 0, sy = 0, st = 0, moved = false;

  stage.addEventListener('pointerdown', function (e) {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (!e.isPrimary) return;
    if (dirOpen) return;
    if (e.target.closest && e.target.closest(NO_SWIPE)) return;
    tracking = true; moved = false;
    sx = e.clientX; sy = e.clientY; st = Date.now();
  });

  stage.addEventListener('pointermove', function (e) {
    if (!tracking) return;
    if (Math.abs(e.clientX - sx) > 8 || Math.abs(e.clientY - sy) > 8) moved = true;
  });

  function endSwipe(e) {
    if (!tracking) return;
    tracking = false;
    if (!moved) return;
    const dx = e.clientX - sx;
    const dy = e.clientY - sy;
    const dt = Date.now() - st;
    if (dt > 1200) return;
    if (Math.abs(dx) < 64) return;
    if (Math.abs(dx) < Math.abs(dy) * 1.25) return;
    if (gameName) return;
    if (dx < 0) goTo(cur + 1);
    else goTo(cur - 1);
  }
  stage.addEventListener('pointerup', endSwipe);
  stage.addEventListener('pointercancel', function () { tracking = false; });

  /* ---------------- 配色切换：喜庆红（默认） / 浅色原版 ---------------- */
  const btnTheme = document.getElementById('btn-theme');
  function currentTheme() {
    return document.documentElement.classList.contains('classic') ? 'classic' : 'festive';
  }
  function applyTheme(mode, save) {
    document.documentElement.classList.toggle('festive', mode === 'festive');
    document.documentElement.classList.toggle('classic', mode === 'classic');
    if (btnTheme) {
      const tip = mode === 'festive' ? '当前：喜庆红版 · 点一下切回浅色原版' : '当前：浅色原版 · 点一下切回喜庆红版';
      btnTheme.title = tip;
      btnTheme.setAttribute('aria-label', tip);
    }
    if (save) {
      try { localStorage.setItem('gala_theme', mode); } catch (e) {}
      try {
        const u = new URL(location.href);
        if (mode === 'classic') u.searchParams.set('theme', 'classic');
        else u.searchParams.delete('theme');
        history.replaceState(null, '', u.pathname + u.search + u.hash);
      } catch (e) {}
    }
  }
  if (btnTheme) {
    btnTheme.addEventListener('click', function () {
      applyTheme(currentTheme() === 'festive' ? 'classic' : 'festive', true);
    });
  }
  applyTheme(currentTheme(), false);

  /* ---------------- 全屏 ---------------- */
  function isFs() {
    return !!(document.fullscreenElement || document.webkitFullscreenElement);
  }
  function syncFs() {
    btnFs.classList.toggle('on', isFs());
    btnFs.setAttribute('aria-label', isFs() ? '退出全屏' : '全屏');
  }
  btnFs.addEventListener('click', function () {
    if (isFs()) {
      (document.exitFullscreen || document.webkitExitFullscreen || function () {}).call(document);
    } else {
      const el = document.documentElement;
      const req = el.requestFullscreen || el.webkitRequestFullscreen;
      if (req) {
        const p = req.call(el);
        if (p && p.catch) p.catch(function () {});
      }
    }
  });
  document.addEventListener('fullscreenchange', syncFs);
  document.addEventListener('webkitfullscreenchange', syncFs);

  /* ---------------- 键盘（有键盘时也可用） ---------------- */
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') {
      if (dirOpen) { closeDir(); return; }
      if (gameName) { closeGame(true); return; }
      return;
    }
    if (dirOpen) return;
    if (e.target && /^(INPUT|TEXTAREA)$/.test(e.target.tagName)) return;
    if (gameName) return;
    if (e.key === 'ArrowRight' || e.key === 'PageDown') { e.preventDefault(); goTo(cur + 1); }
    else if (e.key === 'ArrowLeft' || e.key === 'PageUp') { e.preventDefault(); goTo(cur - 1); }
    else if (e.key === 'Home') { e.preventDefault(); goToId('cover'); }
    else if (e.key === 'End') { e.preventDefault(); goToId('ending'); }
  });

  // 支持手动改地址栏 hash 直达（也便于分享某一页）
  window.addEventListener('hashchange', function () {
    const id = location.hash.replace('#', '');
    if (!id) return;
    const idx = slides.findIndex(function (s) { return s.dataset.id === id; });
    if (idx >= 0 && idx !== cur) {
      if (dirOpen) closeDir();
      goTo(idx);
    }
  });

  /* ---------------- 初始化：支持 #slide-id 直达 ---------------- */
  (function init() {
    const hash = location.hash.replace('#', '');
    const idx = hash ? slides.findIndex(function (s) { return s.dataset.id === hash; }) : 0;
    if (idx > 0) {
      slides[0].classList.remove('active');
      slides[idx].classList.add('active');
      cur = idx;
      preloadSlideAudio(slides[idx]);
    }
    updateChrome();
    warmSongs();
    setActivePlayer(slides[cur].querySelector('.player'));
    preloadUpcomingSong(cur);
    syncFs();
  })();

})();
