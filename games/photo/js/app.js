/* 童年照相馆 · 猜猜我是谁 —— 应用主逻辑 */
(function () {
  'use strict';

  /* ========================================================================
     工具与图标
     ======================================================================== */

  const S = (paths) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`;

  const ICONS = {
    album: S('<rect x="3" y="4" width="18" height="16" rx="3"/><circle cx="8.3" cy="9.4" r="1.5"/><path d="M21 15.2l-4.4-4.4L7.2 20"/>'),
    close: S('<path d="M6 6l12 12M18 6L6 18"/>'),
    soundOn: S('<path d="M4 9.5v5h3.6l4.4 3.6V5.9L7.6 9.5H4z"/><path d="M15.5 9a4 4 0 0 1 0 6M18.5 6.5a7.5 7.5 0 0 1 0 11"/>'),
    soundOff: S('<path d="M4 9.5v5h3.6l4.4 3.6V5.9L7.6 9.5H4z"/><path d="M16 9.5l5 5M21 9.5l-5 5"/>'),
    expand: S('<path d="M8.5 3.5H3.5v5M15.5 3.5h5v5M20.5 15.5v5h-5M8.5 20.5h-5v-5"/>'),
    compress: S('<path d="M3.5 8.5h5v-5M20.5 8.5h-5v-5M15.5 20.5v-5h5M8.5 20.5v-5h-5"/>'),
    arrowRight: S('<path d="M4.5 12h15M13 5.5l6.5 6.5-6.5 6.5"/>'),
    eye: S('<path d="M2.5 12S6.2 5.7 12 5.7 21.5 12 21.5 12 17.8 18.3 12 18.3 2.5 12 2.5 12Z"/><circle cx="12" cy="12" r="3"/>'),
    check: S('<path d="M4.5 12.5l5 5L19.5 6.8"/>'),
    lock: S('<rect x="5" y="10.5" width="14" height="10" rx="2.2"/><path d="M8 10.5V8a4 4 0 0 1 8 0v2.5"/><circle cx="12" cy="15.4" r="1.2" fill="currentColor" stroke="none"/>'),
    plus: S('<path d="M12 5v14M5 12h14"/>'),
    upload: S('<path d="M12 16V4.5M7.5 9L12 4.5 16.5 9M4 20h16"/>'),
    download: S('<path d="M12 4.5V16M7.5 11.5L12 16l4.5-4.5M4 20h16"/>'),
    trash: S('<path d="M4 7h16M9.5 7V4h5v3M6.5 7l1 13h9l1-13M10 11v5.5M14 11v5.5"/>'),
    refresh: S('<path d="M20 11a8 8 0 1 0-2.3 6.6M20 4.8V11h-6.2"/>'),
    frame: S('<rect x="3.5" y="5" width="17" height="14" rx="2.5"/><path d="M3.5 16l4.8-4.8L13 15.7l2.7-2.7 4.8 4.8"/><circle cx="8.5" cy="9.5" r="1.3" fill="currentColor" stroke="none"/>'),
    target: S('<circle cx="12" cy="12" r="7.5"/><circle cx="12" cy="12" r="2.5"/><path d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3"/>'),
    squiggle: '<svg viewBox="0 0 90 34" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 8c12 16 22-8 34 3s18 13 30 3"/><path d="M59 5l10 9-13 4"/></svg>'
  };

  const ESC_MAP = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  function esc(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, (ch) => ESC_MAP[ch]);
  }

  function $(selector, root) {
    return (root || document).querySelector(selector);
  }

  function shuffle(list) {
    const arr = list.slice();
    for (let i = arr.length - 1; i > 0; i -= 1) {
      const j = Math.floor(Math.random() * (i + 1));
      [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    return arr;
  }

  function initials(name) {
    const chars = Array.from(String(name || '').trim());
    return chars.length ? chars[0] : '?';
  }

  function formatAge(age) {
    const raw = String(age == null ? '' : age).trim();
    if (!raw) return '';
    return /^\d+$/.test(raw) ? raw + ' 岁' : raw;
  }

  function uniqueNameCount(list) {
    return new Set(list.map((item) => item.name.trim()).filter(Boolean)).size;
  }

  function canChallenge(list) {
    return list.length >= 4 && uniqueNameCount(list) >= 4;
  }

  function isAllDemo(list) {
    return list.length > 0 && list.every((item) => item.demo === true);
  }

  function prefersReducedMotion() {
    return window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  }

  /* ========================================================================
     状态
     ======================================================================== */

  const state = {
    screen: 'home',
    settings: Store.loadSettings(),
    library: [],
    game: null,
    lib: {
      selectedId: null,
      isNew: false,
      draft: { childPhoto: '', nowPhoto: '' },
      dirty: false
    }
  };

  const els = {
    view: document.getElementById('view'),
    topbar: document.getElementById('topbar'),
    confirm: document.getElementById('confirmDialog'),
    toast: document.getElementById('toast'),
    importFile: document.getElementById('importFile'),
    soundToggle: document.getElementById('soundToggle'),
    fullscreenBtn: document.getElementById('fullscreenBtn'),
    libraryBtn: document.getElementById('headerLibraryBtn')
  };

  let timerHandle = null;
  let timerDeadline = 0;
  let timerLimitMs = 0;
  let lastTickSecond = -1;
  let toastTimer = null;
  let confirmCallback = null;

  Sound.init(state.settings.sound);

  /* ========================================================================
     顶部栏
     ======================================================================== */

  function updateHeader() {
    const soundOn = state.settings.sound;
    els.soundToggle.innerHTML = soundOn ? ICONS.soundOn : ICONS.soundOff;
    els.soundToggle.classList.toggle('is-off', !soundOn);
    els.soundToggle.setAttribute('aria-label', soundOn ? '关闭音效' : '开启音效');
    els.soundToggle.setAttribute('aria-pressed', String(soundOn));
    els.soundToggle.title = soundOn ? '音效：开 (M)' : '音效：关 (M)';

    const isFull = !!document.fullscreenElement;
    els.fullscreenBtn.innerHTML = isFull ? ICONS.compress : ICONS.expand;
    els.fullscreenBtn.setAttribute('aria-label', isFull ? '退出全屏' : '进入全屏');
    els.fullscreenBtn.title = isFull ? '退出全屏 (F)' : '全屏 (F)';

    const onLibrary = state.screen === 'library';
    els.libraryBtn.hidden = state.screen === 'game';
    els.libraryBtn.classList.toggle('is-close', onLibrary);
    els.libraryBtn.innerHTML = onLibrary ? ICONS.close + '<span>返回</span>' : ICONS.album + '<span>素材库</span>';
    els.libraryBtn.setAttribute('aria-label', onLibrary ? '关闭素材库，返回首页' : '打开素材库');
    els.libraryBtn.title = onLibrary ? '关闭素材库' : '管理同学照片与活动名称';
  }

  function render() {
    document.body.dataset.screen = state.screen;
    updateHeader();
    if (state.screen === 'home') renderHome();
    else if (state.screen === 'game') renderGame();
    else if (state.screen === 'result') renderResult();
    else if (state.screen === 'library') renderLibrary();
  }

  function focusView() {
    if (!els.view) return;
    els.view.focus({ preventScroll: true });
  }

  /* ========================================================================
     首页
     ======================================================================== */

  function effectiveMode() {
    return state.settings.mode === 'challenge' && canChallenge(state.library) ? 'challenge' : 'party';
  }

  function effectiveCount(n) {
    const count = state.settings.count;
    return count > 0 && count < n ? count : 0;
  }

  const TICKER_ITEMS = ['翻开老相册', '猜猜我是谁', '认对全场鼓掌', '认错才艺表演', '童年照大挑战', '元旦快乐'];

  function tickerGroupHTML() {
    return TICKER_ITEMS.map((text, i) => `<span${i % 2 ? ' class="t-red"' : ''}>${text}</span><span class="t-star" aria-hidden="true">★</span>`).join('');
  }

  function stackCardHTML(cls, tapeCls, label, record) {
    return `<figure class="stack-card ${cls}">
      <span class="tape ${tapeCls}" aria-hidden="true"></span>
      <div class="stack-photo">${record
        ? `<img src="${esc(photoSrc(record))}" alt="" draggable="false" decoding="async">`
        : '<div class="stack-photo-empty">虚位以待<br>等你来填</div>'}</div>
      <figcaption class="stack-caption"><span>${label}</span><b>???</b></figcaption>
    </figure>`;
  }

  function homeVisualHTML(lib) {
    const n = lib.length;
    const slots = n >= 3 ? [lib[0], lib[1], lib[2]] : n === 2 ? [null, lib[0], lib[1]] : n === 1 ? [null, lib[0], null] : [null, null, null];
    const allDemo = isAllDemo(lib);
    const flagText = allDemo ? '全班童年照 · 已就位' : n ? '本机素材 · 仅保存在这台电脑' : '素材库待补充';
    const sealBig = n ? `${n} 位` : '就等';
    const sealSmall = n ? '神秘萌娃' : '你来填啦';

    return `<div class="home-visual">
      <div class="photo-stack" aria-hidden="true">
        ${stackCardHTML('stack-card-1', '', '左边这位', slots[0])}
        ${stackCardHTML('stack-card-2', 'tape-red', 'C 位萌娃', slots[1])}
        ${stackCardHTML('stack-card-3', 'tape-jade', '右边这位', slots[2])}
        <div class="stack-seal"><div><b>${sealBig}</b><span>${sealSmall}</span></div></div>
        <div class="stack-note">谁还没个<br>小时候？${ICONS.squiggle}</div>
        <div class="stack-demo-flag"><i></i>${flagText}</div>
      </div>
    </div>`;
  }

  function renderHome() {
    const lib = state.library;
    const n = lib.length;
    const mode = effectiveMode();
    const canCh = canChallenge(lib);
    const timer = state.settings.timers[mode];
    const count = effectiveCount(n);
    const allDemo = isAllDemo(lib);

    const timerChips = window.APP_DEFAULTS.timers.map((value) => `<button type="button" class="chip-btn" role="radio" aria-checked="${timer === value}" data-action="set-timer" data-value="${value}">${value === 0 ? '不限时' : value + ' 秒'}</button>`).join('');

    const countOptions = [0].concat(window.APP_DEFAULTS.counts.filter((value) => value < n));
    const countChips = countOptions.map((value) => `<button type="button" class="chip-btn" role="radio" aria-checked="${count === value}" data-action="set-count" data-value="${value}">${value === 0 ? `全部 ${n} 题` : `${value} 题`}</button>`).join('');

    let note;
    if (n === 0) note = '素材库还是空的。先点“管理素材”添加几位同学，再回来开局。';
    else if (mode === 'party') note = allDemo ? '主持人控场：亮出童年照，大家自由抢答，最后由你点击揭晓答案。' : '主持人控场：先亮出童年照，再一条条翻线索，最后由你点击揭晓答案。';
    else note = `四选一挑战：每题从 4 个名字里选出正确答案，答对得 100 分${timer > 0 ? '，手快还有最多 50 分速度加成' : '。'}`;

    const titleTag = allDemo ? `全班 ${n} 位` : `${n} 位同学`;

    els.view.innerHTML = `<section class="home" aria-labelledby="heroTitle">
      <div class="home-inner">
        <div class="home-copy">
          <div class="home-kicker">
            <span class="kicker-dot" aria-hidden="true"></span>
            <span class="kicker-title">${esc(state.settings.eventTitle)}</span>
            <span class="kicker-tag">${esc(titleTag)}</span>
          </div>

          <h1 class="hero-title" id="heroTitle" aria-label="猜猜我是谁？">
            <span class="hero-line hero-line-1">猜猜</span>
            <span class="hero-line hero-line-2"><span class="hero-red">我是谁</span><span class="hero-q">？</span></span>
          </h1>

          <p class="hero-sub">翻开老相册，认一认这些<strong>“小不点”</strong>——<br>现在，都是班里的谁？</p>

          <div class="setup-card" role="group" aria-label="开局设置">
            <div class="setup-row">
              <span class="setup-label">玩法</span>
              <div class="seg" role="radiogroup" aria-label="选择玩法">
                <button type="button" class="seg-btn" role="radio" aria-checked="${mode === 'party'}" data-action="set-mode" data-value="party">自由抢答 <small>主持人控场</small></button>
                <button type="button" class="seg-btn" role="radio" aria-checked="${mode === 'challenge'}" data-action="set-mode" data-value="challenge" ${canCh ? '' : 'disabled title="四选一至少需要 4 位不同姓名的同学"'}>四选一 <small>${canCh ? '单人计分' : '需满 4 人'}</small></button>
              </div>
            </div>
            <div class="setup-row">
              <span class="setup-label">倒计时</span>
              <div class="seg" role="radiogroup" aria-label="选择倒计时">${timerChips}</div>
            </div>
            <div class="setup-row">
              <span class="setup-label">题量</span>
              <div class="seg" role="radiogroup" aria-label="选择题量">${countChips}</div>
            </div>
            <p class="setup-note">${note}</p>
          </div>

          <div class="home-actions">
            <button type="button" class="btn btn-primary btn-xl" id="startBtn" data-action="start" ${n === 0 ? 'disabled' : ''}>开始翻相册 ${ICONS.arrowRight}</button>
            <button type="button" class="btn btn-ghost" data-action="open-library">${ICONS.album} 管理素材 <span class="btn-badge">${n}</span></button>
          </div>
        </div>

        ${homeVisualHTML(lib)}
      </div>

      <div class="ticker" aria-hidden="true">
        <div class="ticker-track">
          <div class="ticker-group">${tickerGroupHTML()}</div>
          <div class="ticker-group">${tickerGroupHTML()}</div>
        </div>
      </div>
    </section>`;
  }

  /* ========================================================================
     游戏逻辑
     ======================================================================== */

  function clearTimer() {
    if (timerHandle) {
      clearInterval(timerHandle);
      timerHandle = null;
    }
  }

  function buildOptions(current) {
    const names = new Set([current.name]);
    const distractors = [];
    shuffle(state.library).forEach((record) => {
      if (distractors.length >= 3) return;
      if (!record || !record.name) return;
      if (record.id === current.id) return;
      if (names.has(record.name)) return;
      names.add(record.name);
      distractors.push(record.name);
    });
    return shuffle([current.name].concat(distractors));
  }

  function prepareQuestion(g) {
    const current = g.items[g.index];
    g.phase = 'question';
    g.hintsShown = 1;
    g.selectedName = '';
    g.selectedIndex = -1;
    g.isCorrect = false;
    g.timedOut = false;
    g.earned = 0;
    g.options = g.mode === 'challenge' ? buildOptions(current) : [];
  }

  function startGame(options) {
    options = options || {};
    const lib = state.library;

    if (!options.items && !lib.length) {
      showToast('素材库还是空的，先添加几位同学吧', 'error');
      return;
    }

    let mode = options.mode || effectiveMode();
    if (mode === 'challenge' && !canChallenge(lib)) {
      if (options.items) {
        showToast('素材库里的同学不足 4 位，没法再战错题了', 'error');
        return;
      }
      mode = 'party';
    }

    const settings = state.settings;
    let chosen;
    if (options.items && options.items.length) {
      chosen = shuffle(options.items);
    } else {
      const count = effectiveCount(lib.length);
      chosen = shuffle(lib).slice(0, count > 0 ? count : lib.length);
    }
    if (!chosen.length) {
      showToast('还没有可以出题的同学', 'error');
      return;
    }

    const timerLimit = Number(settings.timers[mode]) || 0;
    state.game = {
      mode,
      timerLimit,
      items: chosen,
      index: 0,
      phase: 'question',
      hintsShown: 1,
      selectedName: '',
      selectedIndex: -1,
      isCorrect: false,
      timedOut: false,
      earned: 0,
      score: 0,
      options: [],
      answers: []
    };

    clearTimer();
    Confetti.clear();
    prepareQuestion(state.game);
    state.screen = 'game';
    render();
    focusView();
    window.scrollTo(0, 0);
    Sound.start();
    startTimer();
  }

  function startTimer() {
    clearTimer();
    const g = state.game;
    if (!g || g.phase !== 'question') {
      return;
    }
    if (!g.timerLimit) {
      updateTimerDisplay(-1);
      return;
    }
    timerLimitMs = g.timerLimit * 1000;
    timerDeadline = performance.now() + timerLimitMs;
    lastTickSecond = Math.ceil(timerLimitMs / 1000);
    updateTimerDisplay(timerLimitMs);
    timerHandle = setInterval(tickTimer, 100);
  }

  function tickTimer() {
    const g = state.game;
    if (!g || g.phase !== 'question' || !g.timerLimit) {
      clearTimer();
      return;
    }
    const remaining = Math.max(0, timerDeadline - performance.now());
    updateTimerDisplay(remaining);
    const sec = Math.ceil(remaining / 1000);
    if (sec !== lastTickSecond && sec > 0 && sec <= 5) {
      lastTickSecond = sec;
      Sound.tick();
    }
    if (remaining <= 0) {
      clearTimer();
      handleTimeout();
    }
  }

  function updateTimerDisplay(remaining) {
    const g = state.game;
    const box = document.getElementById('timerBox');
    if (!box || !g || !g.timerLimit) return;
    if (remaining < 0) return;
    const ring = document.getElementById('timerRing');
    const num = document.getElementById('timerNum');
    const sec = Math.max(0, Math.ceil(remaining / 1000));
    const ratio = timerLimitMs > 0 ? Math.max(0, Math.min(1, remaining / timerLimitMs)) : 0;
    if (ring) ring.style.setProperty('--p', (ratio * 100).toFixed(1));
    if (num) num.textContent = String(sec);
    box.classList.toggle('is-low', remaining <= 5000 && remaining > 0);
    box.setAttribute('aria-label', remaining > 0 ? `剩余 ${sec} 秒` : '时间到');
  }

  function progressPercent(g) {
    const total = g.items.length || 1;
    return Math.round(((g.index + (g.phase === 'revealed' ? 1 : 0)) / total) * 100);
  }

  function photoImgHTML(record, alt) {
    prioritizePhoto(record && record.photo);
    return `<img class="photo-img" src="${esc(photoSrc(record))}" alt="${esc(alt)}" draggable="false" decoding="async"><div class="photo-fallback" hidden aria-hidden="true">${esc(initials(record.name))}</div>`;
  }

  function renderGame() {
    const g = state.game;
    if (!g) return;
    const cur = g.items[g.index];
    const total = g.items.length;
    const isChallenge = g.mode === 'challenge';
    const age = formatAge(cur.age);
    const progress = progressPercent(g);
    const timerHTML = g.timerLimit > 0
      ? `<div class="timer" id="timerBox" role="timer" aria-label="剩余 ${g.timerLimit} 秒"><span class="timer-ring" id="timerRing" style="--p:100"><span id="timerNum">${g.timerLimit}</span></span><span class="timer-label">秒</span></div>`
      : '<div class="timer timer-off" id="timerBox">不限时</div>';
    const scoreOrMode = isChallenge
      ? `<div class="score-chip" id="scoreChip">得分 <b>${g.score}</b></div>`
      : '';
    const modeText = isChallenge ? '四选一挑战' : ('自由抢答 · ' + (g.timerLimit ? g.timerLimit + ' 秒倒计时' : '不限时'));

    els.view.innerHTML = `<section class="game" aria-label="答题界面">
      <div class="game-progress">
        <div class="progress-num"><b>${String(g.index + 1).padStart(2, '0')}</b><span>/ ${String(total).padStart(2, '0')}</span></div>
        <div class="progress-mid">
          <div class="progress-text"><span>童年相册 · 第 ${g.index + 1} 题</span><span>${esc(modeText)}</span></div>
          <div class="progress-track" id="progressTrack" role="progressbar" aria-label="答题进度" aria-valuemin="0" aria-valuemax="${total}" aria-valuenow="${g.index + (g.phase === 'revealed' ? 1 : 0)}"><i id="progressFill" style="width:${progress}%"></i></div>
        </div>
        ${scoreOrMode}
        ${timerHTML}
      </div>

      <div class="game-stage">
        <div class="stage-photo">
          <figure class="game-photo${g.phase === 'question' ? ' is-developing' : ''}" id="gamePhoto">
            <span class="tape tape-red" aria-hidden="true"></span>
            <div class="photo-frame">
              ${photoImgHTML(cur, g.phase === 'revealed' ? `${cur.name}的童年照` : '童年照，猜猜这是谁')}
              <span class="photo-secret">童年照 · 第 ${g.index + 1} 张</span>
              ${g.phase === 'revealed' ? '<span class="photo-stamp">破案！</span>' : ''}
            </div>
            <figcaption class="photo-caption">
              <span class="caption-text">${age ? '拍这张照片时，TA 才' : '猜猜这是谁家的娃？'}</span>
              ${age ? `<span class="age-sticker">${esc(age)}</span>` : ''}
            </figcaption>
          </figure>
        </div>

        <div class="quiz-panel">
          <div class="quiz-card" id="quizCard">${buildQuizCardHTML(g)}</div>
        </div>
      </div>

      <div class="game-foot">
        <div class="foot-keys">
          <span><kbd>空格</kbd> 揭晓 / 继续</span>
          <span><kbd>H</kbd> 翻线索</span>
          <span><kbd>1</kbd>–<kbd>4</kbd> 选答案</span>
          <span><kbd>M</kbd> 静音</span>
        </div>
        <button type="button" class="foot-quit" data-action="quit">结束本轮</button>
      </div>
    </section>`;
  }

  function hintItemHTML(text, index) {
    return `<li class="hint-item"><span class="hint-no">线索 ${index + 1}</span><span class="hint-text">${esc(text)}</span></li>`;
  }

  function answerBoxHTML(record) {
    const age = formatAge(record.age);
    const factHTML = record.funFact
      ? `<p class="answer-fact"><span class="fun-label">小档案</span><span>${esc(record.funFact)}</span></p>`
      : '';
    const nowHTML = record.nowPhoto
      ? `<div class="answer-now"><img src="${esc(record.nowPhoto)}" alt="现在的${esc(record.name)}" draggable="false"><span>现在的 TA</span></div>`
      : '';
    return `<div class="answer-box">
      <div class="answer-main">
        <div>
          <div class="answer-head">
            <span class="answer-kicker">答案就是</span>
            <span class="answer-name">${esc(record.name)}</span>
            ${age ? `<span class="answer-age">${esc(age)}</span>` : ''}
          </div>
          ${factHTML}
        </div>
        ${nowHTML}
      </div>
    </div>`;
  }

  function primaryActionsHTML(g) {
    const last = g.index >= g.items.length - 1;
    return `<div class="quiz-actions">
      <button type="button" class="btn btn-primary btn-next" id="primaryNextBtn" data-action="next">${last ? '查看本轮结果' : '下一题'} ${ICONS.arrowRight}</button>
    </div>`;
  }

  function buildQuizCardHTML(g) {
    const cur = g.items[g.index];
    const revealed = g.phase === 'revealed';
    const isChallenge = g.mode === 'challenge';

    let status = '';
    if (revealed) {
      if (!isChallenge) status = '<span class="status-tag is-good">答案揭晓</span>';
      else if (g.isCorrect) status = `<span class="status-tag is-good">答对啦 +${g.earned} 分</span>`;
      else if (g.timedOut) status = '<span class="status-tag is-muted">时间到</span>';
      else status = '<span class="status-tag is-bad">差一点</span>';
    }

    let heading;
    if (!revealed) heading = '这个萌娃，<br>现在是班里的谁？';
    else if (!isChallenge) heading = '破案啦！<em>原来是 TA</em>';
    else if (g.isCorrect) heading = '答对啦！<em>好眼力</em>';
    else if (g.timedOut) heading = '时间到！<em>看看答案</em>';
    else heading = '差一点！<em>下次一定</em>';

    let body = '';

    if (!isChallenge) {
      if (!revealed) {
        const hints = cur.hints.filter(Boolean);
        const shown = Math.min(g.hintsShown, hints.length);
        const remaining = hints.length - shown;
        const visibleHTML = hints.slice(0, shown).map((text, i) => hintItemHTML(text, i)).join('');
        const lockedHTML = remaining > 0
          ? `<li class="hint-item hint-locked">还有 ${remaining} 条线索，按 H 或点下方按钮翻开</li>`
          : '';
        const emptyHTML = hints.length === 0 ? '<li class="hint-empty">这一题没有线索，全凭眼力硬猜！</li>' : '';
        const hintBtn = remaining > 0
          ? `<button type="button" class="btn btn-secondary" id="hintBtn" data-action="next-hint">再翻一条线索 <small>还剩 ${remaining} 条</small></button>`
          : '';
        body = `<div class="hint-list">${visibleHTML}${lockedHTML}${emptyHTML}</div>
          <div class="quiz-actions">
            ${hintBtn}
            <button type="button" class="btn btn-primary btn-reveal" data-action="reveal">${ICONS.eye} 揭晓答案</button>
          </div>`;
      } else {
        body = answerBoxHTML(cur) + primaryActionsHTML(g);
      }
    } else if (!revealed) {
      const optionsHTML = g.options.map((name, i) => `<button type="button" class="option-btn" data-action="choose-option" data-index="${i}">
        <span class="option-key">${String.fromCharCode(65 + i)}</span>
        <span class="option-name">${esc(name)}</span>
      </button>`).join('');
      body = `<div class="options" role="group" aria-label="四个选项">${optionsHTML}</div>
        <div class="option-prompt"><kbd>1</kbd>–<kbd>4</kbd> 键也可以作答${g.timerLimit ? '，倒计时结束会自动揭晓答案。' : '。'}</div>`;
    } else {
      const optionsHTML = g.options.map((name, i) => {
        const isCorrect = name === cur.name;
        const isSelected = i === g.selectedIndex;
        let cls = 'option-btn';
        let mark = '';
        if (isCorrect) {
          cls += ' is-correct';
          mark = '<span class="option-mark" aria-hidden="true">✓</span>';
        } else if (isSelected && !g.isCorrect) {
          cls += ' is-wrong';
          mark = '<span class="option-mark" aria-hidden="true">✕</span>';
        } else {
          cls += ' is-dim';
        }
        return `<button type="button" class="${cls}" disabled>
          <span class="option-key">${String.fromCharCode(65 + i)}</span>
          <span class="option-name">${esc(name)}</span>${mark}
        </button>`;
      }).join('');
      body = `<div class="options" role="group" aria-label="答案回顾">${optionsHTML}</div>
        ${answerBoxHTML(cur)}
        ${primaryActionsHTML(g)}`;
    }

    return `<div class="quiz-eyebrow">
        <span class="quiz-tag">${isChallenge ? '四选一挑战' : '自由抢答'}</span>
        ${status}
      </div>
      <h2 class="quiz-question">${heading}</h2>
      ${body}`;
  }

  function refreshQuizCard(g) {
    const card = document.getElementById('quizCard');
    if (card) card.innerHTML = buildQuizCardHTML(g);
  }

  function focusNextButton() {
    window.requestAnimationFrame(() => {
      const btn = document.getElementById('primaryNextBtn');
      if (btn) btn.focus({ preventScroll: true });
    });
  }

  function applyRevealState(g) {
    const photo = document.getElementById('gamePhoto');
    if (!photo) return;
    const cur = g.items[g.index];
    photo.classList.remove('is-developing');
    photo.classList.add('is-revealed');
    const img = photo.querySelector('.photo-img');
    if (img) img.alt = `${cur.name}的童年照`;
    const frame = photo.querySelector('.photo-frame');
    if (frame && !frame.querySelector('.photo-stamp')) {
      const stamp = document.createElement('span');
      stamp.className = 'photo-stamp';
      stamp.textContent = '破案！';
      frame.appendChild(stamp);
    }
    const fill = document.getElementById('progressFill');
    if (fill) fill.style.width = progressPercent(g) + '%';
    const track = document.getElementById('progressTrack');
    if (track) track.setAttribute('aria-valuenow', String(g.index + 1));
    const scoreNum = document.querySelector('#scoreChip b');
    if (scoreNum) scoreNum.textContent = String(g.score);
  }

  function confettiFromPhoto() {
    const photo = document.getElementById('gamePhoto');
    if (!photo) return;
    const rect = photo.getBoundingClientRect();
    Confetti.burst(rect.left + rect.width / 2, rect.top + rect.height * 0.44, 44);
  }

  function nextHint() {
    const g = state.game;
    if (!g || g.mode !== 'party' || g.phase !== 'question') return;
    const hints = g.items[g.index].hints.filter(Boolean);
    if (g.hintsShown >= hints.length) return;
    g.hintsShown += 1;
    Sound.hint();
    refreshQuizCard(g);
    const focusTarget = document.getElementById('hintBtn') || document.querySelector('#quizCard [data-action="reveal"]');
    if (focusTarget) focusTarget.focus({ preventScroll: true });
  }

  function revealParty(timedOut) {
    const g = state.game;
    if (!g || g.mode !== 'party' || g.phase !== 'question') return;
    const remaining = g.timerLimit ? Math.max(0, timerDeadline - performance.now()) : 0;
    clearTimer();
    const cur = g.items[g.index];
    g.phase = 'revealed';
    g.isCorrect = false;
    g.timedOut = !!timedOut;
    g.earned = 0;
    g.selectedName = '';
    g.selectedIndex = -1;
    g.answers.push({ record: cur, chosen: '', correct: false, earned: 0, timedOut: !!timedOut });
    if (timedOut) updateTimerDisplay(0);
    else if (g.timerLimit) updateTimerDisplay(remaining);

    refreshQuizCard(g);
    applyRevealState(g);
    Sound.reveal();
    focusNextButton();
    window.requestAnimationFrame(confettiFromPhoto);
  }

  function chooseOption(index) {
    const g = state.game;
    if (!g || g.mode !== 'challenge' || g.phase !== 'question') return;
    const name = g.options[index];
    if (name == null) return;

    const remaining = g.timerLimit ? Math.max(0, timerDeadline - performance.now()) : 0;
    clearTimer();
    const cur = g.items[g.index];
    const isCorrect = name === cur.name;
    let earned = 0;
    if (isCorrect) {
      earned = 100;
      if (g.timerLimit && timerLimitMs > 0) {
        const ratio = Math.max(0, Math.min(1, remaining / timerLimitMs));
        earned += Math.ceil((ratio * 50) / 10) * 10;
      }
    }

    g.phase = 'revealed';
    g.isCorrect = isCorrect;
    g.timedOut = false;
    g.selectedName = name;
    g.selectedIndex = index;
    g.earned = earned;
    g.score += earned;
    g.answers.push({ record: cur, chosen: name, correct: isCorrect, earned, timedOut: false });
    if (g.timerLimit) updateTimerDisplay(remaining);

    refreshQuizCard(g);
    applyRevealState(g);
    if (isCorrect) {
      Sound.correct();
      window.requestAnimationFrame(confettiFromPhoto);
    } else {
      Sound.wrong();
    }
    focusNextButton();
  }

  function handleTimeout() {
    const g = state.game;
    if (!g || g.phase !== 'question') return;
    clearTimer();
    const cur = g.items[g.index];

    if (g.mode === 'party') {
      revealParty(true);
      return;
    }

    g.phase = 'revealed';
    g.isCorrect = false;
    g.timedOut = true;
    g.selectedName = '';
    g.selectedIndex = -1;
    g.earned = 0;
    g.answers.push({ record: cur, chosen: '', correct: false, earned: 0, timedOut: true });
    updateTimerDisplay(0);
    refreshQuizCard(g);
    applyRevealState(g);
    Sound.timeUp();
    focusNextButton();
  }

  function nextQuestion() {
    const g = state.game;
    if (!g || g.phase !== 'revealed') return;
    if (g.index + 1 >= g.items.length) {
      finishGame();
      return;
    }
    g.index += 1;
    prepareQuestion(g);
    Sound.click();
    Confetti.clear();
    renderGame();
    focusView();
    window.scrollTo(0, 0);
    startTimer();
  }

  function finishGame() {
    const g = state.game;
    if (!g) return;
    clearTimer();
    state.screen = 'result';
    render();
    window.scrollTo(0, 0);
    Sound.finish();
    const total = g.items.length || 1;
    const correct = g.answers.filter((a) => a.correct).length;
    const celebrate = g.mode === 'party' || correct / total >= 0.6;
    if (celebrate) window.setTimeout(() => Confetti.rain(160), 220);
    window.requestAnimationFrame(() => {
      const title = document.getElementById('resultTitle');
      if (title) title.focus({ preventScroll: true });
    });
  }

  function retryWrong() {
    const g = state.game;
    if (!g) return;
    const wrongItems = g.answers.filter((a) => !a.correct).map((a) => a.record);
    if (!wrongItems.length) return;
    startGame({ items: wrongItems, mode: 'challenge' });
  }

  function confirmQuit() {
    if (!state.game) {
      goHomeDirect();
      return;
    }
    openConfirm({
      eyebrow: '结束本轮',
      title: '要离开本轮吗？',
      body: '当前这轮的成绩和进度不会保留。',
      confirmText: '离开本轮',
      cancelText: '继续答题',
      danger: true,
      onConfirm: () => {
        clearTimer();
        Confetti.clear();
        state.game = null;
        goHomeDirect();
      }
    });
  }

  function goHomeDirect() {
    clearTimer();
    Confetti.clear();
    state.game = null;
    state.screen = 'home';
    render();
    focusView();
    window.scrollTo(0, 0);
  }

  /* ========================================================================
     结算页
     ======================================================================== */

  function renderResult() {
    const g = state.game;
    if (!g) {
      goHomeDirect();
      return;
    }
    const total = g.items.length;
    const correct = g.answers.filter((a) => a.correct).length;
    const accuracy = total ? Math.round((correct / total) * 100) : 0;
    const wrong = g.answers.filter((a) => !a.correct);
    const isChallenge = g.mode === 'challenge';

    let titleHTML;
    let stampHTML;
    let subHTML;
    let bodyHTML;

    if (!isChallenge) {
      titleHTML = '相册<em>翻完啦</em>';
      stampHTML = '元旦<br>快乐';
      subHTML = `本轮 ${total} 张童年照全部破案，掌声送给每一位被认出来的同学。`;
      bodyHTML = `<div class="party-banner"><b>全部揭晓 · ${total} / ${total}</b><span>不管认出来几个，快乐先拉满。</span></div>`;
    } else {
      if (accuracy === 100) {
        titleHTML = '班级<em>福尔摩斯</em>';
        stampHTML = '火眼<br>金睛';
      } else if (accuracy >= 80) {
        titleHTML = '童年<em>大侦探</em>';
        stampHTML = '眼力<br>超群';
      } else if (accuracy >= 60) {
        titleHTML = '眼力<em>真不错</em>';
        stampHTML = '继续<br>加油';
      } else {
        titleHTML = '脸盲<em>也没关系</em>';
        stampHTML = '快乐<br>第一';
      }
      subHTML = `<strong>${correct} / ${total}</strong> 位同学被你成功认出，${wrong.length ? '来看看错过的 TA 是谁。' : '一个都没漏掉！'}`;

      const reviewHTML = wrong.length
        ? `<div class="review-list">${wrong.map((a) => `<div class="review-item">
            <img src="${esc(photoSrc(a.record))}" alt="${esc(a.record.name)}的童年照" draggable="false">
            <div class="review-info">
              <div class="review-name">${esc(a.record.name)}</div>
              <small>${a.timedOut ? '时间到，没来得及作答' : '你选了：' + esc(a.chosen || '—')}</small>
            </div>
          </div>`).join('')}</div>`
        : `<div class="review-empty">
            <span class="review-empty-icon">${ICONS.check}</span>
            <div><b>全部答对，没有错题！</b><span>这眼力，建议直接保送侦探社。</span></div>
          </div>`;

      bodyHTML = `<div class="result-grid">
        <div class="result-card score-card">
          <div class="score-label">答对题数</div>
          <div class="score-big">${correct}<span>/ ${total}</span></div>
          <div class="score-title">${accuracy === 100 ? '一位都没认错' : accuracy >= 60 ? '大部分都认出来了' : '没关系，快乐最重要'}</div>
          <div class="score-bar"><i style="width:${accuracy}%"></i></div>
          <div class="score-meta">
            <span class="meta-chip">总分 <b>${g.score}</b></span>
            <span class="meta-chip">正确率 <b>${accuracy}%</b></span>
            <span class="meta-chip">${g.timerLimit ? '限时 <b>' + g.timerLimit + '</b> 秒' : '<b>不限时</b> 挑战'}</span>
          </div>
        </div>
        <div class="result-card review-card">
          <div class="review-head">
            <h2>错题回放</h2>
            <span class="review-count">${wrong.length ? '漏掉 ' + wrong.length + ' 位' : '全对'}</span>
          </div>
          ${reviewHTML}
        </div>
      </div>`;
    }

    const wallHTML = `<div class="result-wall">
      <div class="wall-title">今日破案名单 · ${total} 人</div>
      <div class="wall-grid">
        ${g.items.map((record) => {
          const age = formatAge(record.age);
          return `<figure class="mini-card">
            <div class="mini-photo"><img src="${esc(photoSrc(record))}" alt="${esc(record.name)}的童年照" loading="lazy" draggable="false"></div>
            <figcaption><b>${esc(record.name)}</b><small>${age ? esc(age) : '童年照'}</small></figcaption>
          </figure>`;
        }).join('')}
      </div>
    </div>`;

    const retryBtn = isChallenge && wrong.length
      ? `<button type="button" class="btn btn-secondary" data-action="retry-wrong">${ICONS.target} 只练错题（${wrong.length}）</button>`
      : '';

    els.view.innerHTML = `<section class="result" aria-labelledby="resultTitle">
      <div class="result-inner">
        <div class="result-head">
          <div class="result-kicker">${esc(state.settings.eventTitle)} · 本轮结束</div>
          <h1 class="result-title" id="resultTitle" tabindex="-1">${titleHTML}</h1>
          <p class="result-sub">${subHTML}</p>
          <div class="result-stamp" aria-hidden="true"><span>${stampHTML}</span></div>
        </div>

        ${bodyHTML}
        ${wallHTML}

        <div class="result-actions">
          <button type="button" class="btn btn-primary btn-xl" data-action="replay">${ICONS.refresh} 再玩一轮</button>
          ${retryBtn}
          <button type="button" class="btn btn-secondary btn-xl" data-action="go-home">回到首页</button>
        </div>
      </div>
    </section>`;
  }

  /* ========================================================================
     素材库
     ======================================================================== */

  function currentRecord() {
    if (state.lib.isNew) return null;
    return state.library.find((item) => item.id === state.lib.selectedId) || null;
  }

  function setDraftFromRecord(record) {
    state.lib.draft = record
      ? { childPhoto: record.photo || '', nowPhoto: record.nowPhoto || '' }
      : { childPhoto: '', nowPhoto: '' };
    state.lib.dirty = false;
  }

  function selectLibraryRecord(id) {
    const record = state.library.find((item) => item.id === id);
    if (!record) return;
    state.lib.selectedId = id;
    state.lib.isNew = false;
    setDraftFromRecord(record);
    renderLibrary();
    window.scrollTo(0, 0);
  }

  function openLibrary() {
    state.screen = 'library';
    state.lib.dirty = false;
    state.lib.isNew = false;
    state.lib.selectedId = state.library[0] ? state.library[0].id : null;
    setDraftFromRecord(state.library[0] || null);
    render();
    focusView();
    window.scrollTo(0, 0);
  }

  function guardDirty(callback) {
    if (state.screen === 'library' && state.lib.dirty) {
      openConfirm({
        eyebrow: '还没保存',
        title: '放弃刚才的修改？',
        body: '切换或离开后，刚才填写的内容不会保留。',
        confirmText: '放弃修改',
        cancelText: '继续编辑',
        danger: true,
        onConfirm: () => {
          state.lib.dirty = false;
          callback();
        }
      });
    } else {
      callback();
    }
  }

  function closeLibrary() {
    if (state.screen !== 'library') return;
    guardDirty(() => {
      state.lib.dirty = false;
      state.screen = 'home';
      render();
      focusView();
      window.scrollTo(0, 0);
    });
  }

  function startNewRecord() {
    state.lib.isNew = true;
    state.lib.selectedId = null;
    setDraftFromRecord(null);
    renderLibrary();
    window.scrollTo(0, 0);
    window.requestAnimationFrame(() => {
      const nameInput = document.getElementById('fieldName');
      if (nameInput) nameInput.focus({ preventScroll: true });
    });
  }

  function resetDraft() {
    const record = currentRecord();
    setDraftFromRecord(record);
    renderLibrary();
    window.scrollTo(0, 0);
  }

  function markDirty() {
    state.lib.dirty = true;
    const flag = document.getElementById('dirtyFlag');
    if (flag) flag.hidden = false;
    const resetBtn = document.querySelector('#recordForm [data-action="lib-reset-draft"]');
    if (resetBtn) resetBtn.disabled = false;
  }

  function uploadEmptyHTML(kind) {
    if (kind === 'child') {
      return '<div class="upload-empty"><span class="upload-plus" aria-hidden="true">+</span><b>上传童年照</b><small>JPG / PNG / WebP</small></div>';
    }
    return '<div class="upload-empty"><span class="upload-plus" aria-hidden="true">+</span><b>选填</b></div>';
  }

  function childUploadInnerHTML() {
    const photo = state.lib.draft.childPhoto;
    if (!photo) return uploadEmptyHTML('child');
    return `<img src="${esc(photo)}" alt="童年照预览" draggable="false"><span class="upload-change">点击更换</span>`;
  }

  function nowFieldInnerHTML() {
    const photo = state.lib.draft.nowPhoto;
    return `<div class="now-wrap">
      <label class="upload-box upload-now${photo ? ' has-photo' : ''}" id="nowPhotoBox" for="nowPhotoInput">
        ${photo ? `<img src="${esc(photo)}" alt="现在的照片预览" draggable="false"><span class="upload-change">更换</span>` : uploadEmptyHTML('now')}
      </label>
      ${photo ? '<button type="button" class="upload-clear" data-action="clear-now" aria-label="移除现在的照片" title="移除现在的照片">×</button>' : ''}
    </div>`;
  }

  function updatePhotoPreview(kind) {
    if (kind === 'child') {
      const box = document.getElementById('childPhotoBox');
      if (!box) return;
      box.classList.toggle('has-photo', !!state.lib.draft.childPhoto);
      box.innerHTML = childUploadInnerHTML();
    } else {
      const field = document.getElementById('nowPhotoField');
      if (!field) return;
      field.innerHTML = nowFieldInnerHTML();
    }
  }

  function libListHTML() {
    if (!state.library.length) {
      return '<div class="lib-list-empty">还没有同学<br>点上方按钮添加第一位吧</div>';
    }
    return state.library.map((record) => {
      const active = !state.lib.isNew && record.id === state.lib.selectedId;
      const meta = [formatAge(record.age), (record.hints.filter(Boolean).length ? '线索 ' + record.hints.filter(Boolean).length + ' 条' : '暂无线索')].filter(Boolean).join(' · ');
      return `<button type="button" class="lib-item${active ? ' is-active' : ''}" data-action="lib-select" data-id="${esc(record.id)}" aria-pressed="${active}">
        <span class="lib-item-thumb"><img src="${esc(photoSrc(record))}" alt="" draggable="false"></span>
        <span class="lib-item-text">
          <span class="lib-item-name">${esc(record.name)}${record.demo ? '<span class="demo-tag">内置</span>' : ''}</span>
          <span class="lib-item-meta">${esc(meta)}</span>
        </span>
      </button>`;
    }).join('');
  }

  function editorHTML() {
    const isNew = state.lib.isNew;
    const record = currentRecord();
    if (!isNew && !record) return emptyLibraryHTML();

    const draft = state.lib.draft;
    const hints = record ? record.hints : ['', '', ''];
    const hintLabels = ['线索 1', '线索 2', '线索 3'];

    return `<div class="editor-head">
        <div>
          <span class="editor-kicker">${isNew ? '添加新同学' : '正在编辑'}</span>
          <h2 class="editor-title">${isNew ? '这位萌娃是谁？' : esc(record.name)}</h2>
        </div>
        <span class="dirty-flag" id="dirtyFlag" ${state.lib.dirty ? '' : 'hidden'}>有未保存的修改</span>
      </div>

      <form id="recordForm" novalidate autocomplete="off">
        <div class="form-grid">
          <div class="photo-col">
            <span class="field-label">童年照 <i>*</i></span>
            <label class="upload-box${draft.childPhoto ? ' has-photo' : ''}" id="childPhotoBox" for="childPhotoInput">
              ${childUploadInnerHTML()}
            </label>
            <div class="now-block">
              <span class="field-label">现在的照片 <em>选填</em></span>
              <div id="nowPhotoField">${nowFieldInnerHTML()}</div>
            </div>
          </div>

          <div class="text-col">
            <div class="field-row">
              <div class="field">
                <label for="fieldName">姓名 <i>*</i></label>
                <input id="fieldName" name="name" type="text" maxlength="12" placeholder="比如：林小满" value="${esc(record ? record.name : '')}" required>
              </div>
              <div class="field">
                <label for="fieldAge">拍照时几岁</label>
                <input id="fieldAge" name="age" type="text" maxlength="6" inputmode="numeric" placeholder="比如：4" value="${esc(record ? record.age : '')}">
              </div>
            </div>

            <div class="hints-label"><span>三条线索</span><small>抢答模式会逐条翻开，选填</small></div>
            <div class="hint-fields">
              ${[0, 1, 2].map((i) => `<div class="hint-input-row">
                <span class="hint-index" aria-hidden="true">${i + 1}</span>
                <div class="field" style="flex:1">
                  <label class="sr-only" for="fieldHint${i + 1}" style="position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0)">${hintLabels[i]}</label>
                  <input id="fieldHint${i + 1}" name="hint${i + 1}" type="text" maxlength="80" placeholder="${i === 0 ? '比如：一笑就漏风，全班最早掉门牙的人。' : i === 1 ? '比如：元旦晚会永远的气氛组。' : '比如：现在也是班里的开心果。'}" value="${esc(hints[i] || '')}">
                </div>
              </div>`).join('')}
            </div>

            <div class="field" style="margin-top:8px">
              <label for="fieldFun">一句趣事 <em style="font-style:normal;opacity:.8">揭晓答案时展示，选填</em></label>
              <textarea id="fieldFun" name="funFact" rows="2" maxlength="160" placeholder="比如：据说这张照片拍完，道具橘子就被他吃掉了。">${esc(record ? record.funFact : '')}</textarea>
            </div>
          </div>
        </div>

        <input type="file" id="childPhotoInput" accept="image/*" hidden>
        <input type="file" id="nowPhotoInput" accept="image/*" hidden>

        <div class="form-actions">
          ${isNew
            ? '<button type="button" class="btn btn-quiet" data-action="lib-cancel-new">取消添加</button>'
            : `<button type="button" class="btn btn-sm btn-danger" data-action="lib-delete">${ICONS.trash} 删除这位同学</button>`}
          <div class="form-actions-right">
            <button type="button" class="btn btn-secondary btn-sm" data-action="lib-reset-draft" ${state.lib.dirty ? '' : 'disabled'}>还原修改</button>
            <button type="submit" class="btn btn-primary" id="saveRecordBtn">${ICONS.check} 保存到素材库</button>
          </div>
        </div>
        <p class="editor-tip">${isNew || record.demo ? '内置名单里的同学保存后会转为你的自定义素材。' : ''}照片会压缩到 900px 以内并清除拍摄信息，新增或修改的记录只保存在这台电脑的浏览器里。</p>
      </form>`;
  }

  function emptyLibraryHTML() {
    return `<div class="lib-empty">
      <span class="lib-empty-icon">${ICONS.frame}</span>
      <h2>素材库空空的</h2>
      <p>添加几位同学的照片，就能开始翻相册啦。新增或修改的同学只保存在这台电脑的浏览器里，不会上传到网络。</p>
      <div class="lib-empty-actions">
        <button type="button" class="btn btn-primary" data-action="lib-new">${ICONS.plus} 添加第一位同学</button>
        <button type="button" class="btn btn-secondary" data-action="lib-restore">${ICONS.refresh} 恢复全班名单</button>
      </div>
    </div>`;
  }

  function renderLibrary() {
    if (state.library.length && !state.lib.isNew && !currentRecord()) {
      state.lib.selectedId = state.library[0].id;
      setDraftFromRecord(state.library[0]);
    }
    const n = state.library.length;
    const allDemo = isAllDemo(state.library);

    els.view.innerHTML = `<section class="library" aria-labelledby="libTitle">
      <div class="lib-head">
        <div class="lib-title-wrap">
          <h1 class="lib-title" id="libTitle">素材库 <span>${allDemo ? `当前是内置的全班 ${n} 位同学童年照` : `共 ${n} 位同学`}</span></h1>
          <p class="lib-privacy">${ICONS.lock} 全班 ${n} 位同学的童年照已内置在本页面（已压缩并清除拍摄信息）；新增或修改的同学只保存在这台电脑的浏览器里。</p>
        </div>
        <div class="lib-head-actions">
          <button type="button" class="btn btn-sm btn-secondary" data-action="lib-import">${ICONS.upload} 导入素材包</button>
          <button type="button" class="btn btn-sm btn-secondary" data-action="lib-export">${ICONS.download} 导出素材包</button>
          <button type="button" class="btn btn-sm btn-secondary" data-action="lib-restore">${ICONS.refresh} 恢复全班名单</button>
        </div>
      </div>

      <div class="lib-grid">
        <aside class="lib-side" aria-label="同学名单">
          <button type="button" class="btn btn-primary lib-new" data-action="lib-new">${ICONS.plus} 新增一位同学</button>
          <div class="lib-list-card">
            <div class="lib-list-head"><span>同学名单</span><b>${n}</b></div>
            <div class="lib-list">${libListHTML()}</div>
          </div>
          <div class="event-box">
            <label for="eventTitleInput">联欢会抬头（显示在首页）</label>
            <input id="eventTitleInput" type="text" maxlength="40" value="${esc(state.settings.eventTitle)}" placeholder="比如：高三（10）班 · 2027 元旦联欢会">
          </div>
        </aside>

        <div class="lib-editor" id="libEditor" aria-label="编辑区">
          ${editorHTML()}
        </div>
      </div>
    </section>`;
  }

  function collectFormValues() {
    const read = (id) => {
      const el = document.getElementById(id);
      return el ? el.value : '';
    };
    return {
      name: Store.cleanText(read('fieldName'), 12),
      age: Store.cleanText(read('fieldAge'), 8),
      photo: state.lib.draft.childPhoto,
      nowPhoto: state.lib.draft.nowPhoto,
      hints: [read('fieldHint1'), read('fieldHint2'), read('fieldHint3')].map((text) => Store.cleanText(text, 80)),
      funFact: Store.cleanText(read('fieldFun'), 160)
    };
  }

  async function handleSaveRecord() {
    const values = collectFormValues();
    const nameInput = document.getElementById('fieldName');
    const photoBox = document.getElementById('childPhotoBox');

    const invalid = [];
    if (!values.name) {
      invalid.push(nameInput);
      if (nameInput) {
        nameInput.classList.add('is-invalid');
        nameInput.placeholder = '请先填写姓名';
      }
    }
    if (!values.photo) {
      photoBox.classList.add('is-invalid');
      invalid.push(photoBox);
    }
    if (invalid.length) {
      showToast(!values.name ? '还差一个姓名没填' : '还差一张童年照没上传', 'error');
      if (invalid[0] && invalid[0].focus) invalid[0].focus();
      return;
    }

    const existing = currentRecord();
    const record = {
      id: existing ? existing.id : Store.generateId(),
      demo: false,
      name: values.name,
      age: values.age,
      photo: values.photo,
      nowPhoto: values.nowPhoto,
      hints: values.hints,
      funFact: values.funFact
    };

    let nextLibrary;
    if (existing) {
      nextLibrary = state.library.map((item) => (item.id === existing.id ? record : item));
    } else {
      nextLibrary = state.library.concat(record);
    }

    const saveBtn = document.getElementById('saveRecordBtn');
    if (saveBtn) saveBtn.disabled = true;
    try {
      await Store.saveLibrary(nextLibrary);
      state.library = nextLibrary;
      state.lib.isNew = false;
      state.lib.selectedId = record.id;
      setDraftFromRecord(record);
      renderLibrary();
      window.scrollTo(0, 0);
      Sound.click();
      showToast(existing ? '修改已保存到素材库' : '新同学已加入素材库', 'success');
    } catch (err) {
      if (saveBtn) saveBtn.disabled = false;
      showToast(err.message || '保存失败，请稍后再试', 'error');
    }
  }

  function requestDeleteRecord() {
    const record = currentRecord();
    if (!record) return;
    openConfirm({
      eyebrow: '删除同学',
      title: `删除「${record.name}」？`,
      body: '这位同学的童年照、线索和趣事都会从素材库移除，删除后不能撤销。',
      confirmText: '确认删除',
      cancelText: '留着吧',
      danger: true,
      onConfirm: async () => {
        const nextLibrary = state.library.filter((item) => item.id !== record.id);
        try {
          await Store.saveLibrary(nextLibrary);
          state.library = nextLibrary;
          state.lib.isNew = false;
          state.lib.dirty = false;
          const nextRecord = nextLibrary[0] || null;
          state.lib.selectedId = nextRecord ? nextRecord.id : null;
          setDraftFromRecord(nextRecord);
          if (state.screen === 'library') {
            renderLibrary();
            window.scrollTo(0, 0);
          }
          Sound.paper();
          showToast(`已删除「${record.name}」`, 'success');
        } catch (err) {
          showToast(err.message || '删除失败，请稍后再试', 'error');
        }
      }
    });
  }

  function requestRestoreDemo() {
    openConfirm({
      eyebrow: '恢复全班名单',
      title: `恢复全班 ${window.DEMO_CLASSMATES.length} 位同学？`,
      body: `当前素材库里的 ${state.library.length} 位同学会被全部替换成内置的全班童年照名单，这个操作不能撤销。建议先导出素材包备份。`,
      confirmText: '恢复全班名单',
      cancelText: '再想想',
      danger: true,
      onConfirm: async () => {
        try {
          const items = await Store.resetLibrary();
          state.library = items;
          state.lib.isNew = false;
          state.lib.dirty = false;
          state.lib.selectedId = items[0] ? items[0].id : null;
          setDraftFromRecord(items[0] || null);
          renderLibrary();
          window.scrollTo(0, 0);
          Sound.click();
          showToast(`已恢复全班 ${window.DEMO_CLASSMATES.length} 位同学`, 'success');
        } catch (err) {
          showToast(err.message || '恢复失败，请稍后再试', 'error');
        }
      }
    });
  }

  function exportLibrary() {
    if (!state.library.length) {
      showToast('素材库是空的，没有可以导出的同学', 'error');
      return;
    }
    const payload = Store.makeExportPayload(state.library);
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const now = new Date();
    const stamp = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}`;
    const a = document.createElement('a');
    a.href = url;
    a.download = `童年照相馆-素材包-${stamp}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1500);
    Sound.click();
    showToast('素材包已导出，记得妥善保存', 'success');
  }

  async function handleImportFile() {
    const input = els.importFile;
    const file = input.files && input.files[0];
    input.value = '';
    if (!file) return;

    if (file.size > 60 * 1024 * 1024) {
      showToast('素材包超过 60MB，太大了，请精简后再试', 'error');
      return;
    }

    let data;
    try {
      const text = await file.text();
      data = JSON.parse(text);
    } catch (err) {
      showToast('这个文件不是有效的 JSON 素材包', 'error');
      return;
    }

    let result;
    try {
      result = Store.validateImport(data);
    } catch (err) {
      showToast(err.message || '素材包校验失败', 'error');
      return;
    }

    const skippedNote = result.skipped ? `另有 ${result.skipped} 条无效记录会被忽略。` : '';
    openConfirm({
      eyebrow: '导入素材包',
      title: `导入 ${result.items.length} 位同学？`,
      body: `导入后会替换当前素材库里的 ${state.library.length} 位同学。${skippedNote}`,
      confirmText: '替换并导入',
      cancelText: '取消',
      danger: true,
      onConfirm: async () => {
        try {
          await Store.saveLibrary(result.items);
          state.library = result.items;
          state.lib.isNew = false;
          state.lib.dirty = false;
          state.lib.selectedId = result.items[0] ? result.items[0].id : null;
          setDraftFromRecord(result.items[0] || null);
          if (state.screen === 'library') {
            renderLibrary();
            window.scrollTo(0, 0);
          }
          Sound.click();
          showToast(`已导入 ${result.items.length} 位同学`, 'success');
        } catch (err) {
          showToast(err.message || '导入失败，请稍后再试', 'error');
        }
      }
    });
  }

  async function handlePhotoFile(kind, file) {
    if (!file) return;
    const boxId = kind === 'child' ? 'childPhotoBox' : 'nowPhotoBox';
    const box = document.getElementById(boxId);
    if (box) box.style.opacity = '0.55';
    try {
      const dataUrl = await Store.readImageFile(file, kind === 'child' ? 900 : 700, 0.82);
      if (state.screen !== 'library') return;
      state.lib.draft[kind === 'child' ? 'childPhoto' : 'nowPhoto'] = dataUrl;
      if (box) box.classList.remove('is-invalid');
      markDirty();
      updatePhotoPreview(kind);
    } catch (err) {
      showToast(err.message || '照片处理失败，请换一张试试', 'error');
    } finally {
      const currentBox = document.getElementById(boxId);
      if (currentBox) currentBox.style.opacity = '';
    }
  }

  function resetNowPhoto() {
    if (!state.lib.draft.nowPhoto) return;
    state.lib.draft.nowPhoto = '';
    markDirty();
    updatePhotoPreview('now');
    const resetBtn = document.querySelector('#recordForm [data-action="lib-reset-draft"]');
    if (resetBtn) resetBtn.disabled = false;
  }

  /* ========================================================================
     确认弹窗 / Toast
     ======================================================================== */

  function openConfirm(opts) {
    confirmCallback = typeof opts.onConfirm === 'function' ? opts.onConfirm : null;
    els.confirm.innerHTML = `<div class="confirm-inner">
      <div class="confirm-eyebrow">${esc(opts.eyebrow || '请确认')}</div>
      <h2 class="confirm-title" id="confirmTitle">${esc(opts.title || '')}</h2>
      <p class="confirm-body">${esc(opts.body || '')}</p>
      <div class="confirm-actions">
        <button type="button" class="btn btn-sm btn-secondary" data-action="confirm-cancel">${esc(opts.cancelText || '再想想')}</button>
        <button type="button" class="btn btn-sm ${opts.danger ? 'btn-danger' : 'btn-primary'}" data-action="confirm-ok">${esc(opts.confirmText || '确定')}</button>
      </div>
    </div>`;
    if (els.confirm.open) els.confirm.close();
    if (typeof els.confirm.showModal === 'function') els.confirm.showModal();
    else els.confirm.setAttribute('open', '');
    const cancelBtn = els.confirm.querySelector('[data-action="confirm-cancel"]');
    if (cancelBtn) cancelBtn.focus({ preventScroll: true });
  }

  function closeConfirm() {
    confirmCallback = null;
    if (els.confirm.open) els.confirm.close();
    else els.confirm.removeAttribute('open');
  }

  function showToast(message, type) {
    window.clearTimeout(toastTimer);
    els.toast.textContent = message;
    els.toast.className = 'toast is-show' + (type === 'error' ? ' is-error' : type === 'success' ? ' is-success' : '');
    toastTimer = window.setTimeout(() => {
      els.toast.classList.remove('is-show');
    }, 3000);
  }

  /* ========================================================================
     音效 / 全屏开关
     ======================================================================== */

  function toggleSound() {
    const next = !state.settings.sound;
    state.settings.sound = next;
    Store.saveSettings(state.settings);
    Sound.setEnabled(next);
    updateHeader();
    if (next) Sound.click();
    showToast(next ? '音效已开启' : '音效已静音');
  }

  async function toggleFullscreen() {
    try {
      if (!document.fullscreenElement) {
        if (document.documentElement.requestFullscreen) await document.documentElement.requestFullscreen();
        else showToast('这个浏览器不支持全屏，可以按 F11 试试');
      } else if (document.exitFullscreen) {
        await document.exitFullscreen();
      }
    } catch (err) {
      showToast('全屏切换失败，可以按 F11 试试');
    }
  }

  /* ========================================================================
     彩纸
     ======================================================================== */

  const Confetti = (function () {
    const canvas = document.getElementById('confettiCanvas');
    const ctx = canvas.getContext('2d');
    const colors = ['#E5482D', '#F2B33D', '#1F6E5A', '#FFF9EC', '#241C18', '#F6C9BE'];
    let parts = [];
    let raf = 0;
    let last = 0;

    function pickColor() {
      return colors[Math.floor(Math.random() * colors.length)];
    }

    function resize() {
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const w = window.innerWidth;
      const h = window.innerHeight;
      canvas.width = Math.floor(w * dpr);
      canvas.height = Math.floor(h * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }

    function loop(now) {
      const dt = Math.min(2.4, Math.max(0.35, (now - last) / 16.667));
      last = now;
      ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);
      for (let i = parts.length - 1; i >= 0; i -= 1) {
        const p = parts[i];
        p.life -= dt;
        if (p.life <= 0 || p.y > window.innerHeight + 70) {
          parts.splice(i, 1);
          continue;
        }
        p.vy += p.g * dt;
        p.vx *= p.drag;
        p.x += p.vx * dt + Math.sin((p.life + p.seed) * 0.09) * p.sway * dt;
        p.y += p.vy * dt;
        p.rot += p.vr * dt;
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot);
        ctx.globalAlpha = Math.min(1, p.life / 16);
        ctx.fillStyle = p.color;
        if (p.shape === 'circle') {
          ctx.beginPath();
          ctx.arc(0, 0, p.w / 2, 0, Math.PI * 2);
          ctx.fill();
        } else {
          ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
        }
        ctx.restore();
      }
      if (parts.length) {
        raf = window.requestAnimationFrame(loop);
      } else {
        raf = 0;
        ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);
      }
    }

    function ensureLoop() {
      if (!raf) {
        last = performance.now();
        raf = window.requestAnimationFrame(loop);
      }
    }

    function burst(x, y, count) {
      if (prefersReducedMotion()) return;
      const total = count || 44;
      for (let i = 0; i < total; i += 1) {
        const angle = -Math.PI / 2 + (Math.random() - 0.5) * Math.PI * 1.55;
        const speed = 5 + Math.random() * 12;
        parts.push({
          x,
          y,
          vx: Math.cos(angle) * speed + (Math.random() - 0.5) * 4,
          vy: Math.sin(angle) * speed,
          g: 0.36,
          drag: 0.992,
          w: 6 + Math.random() * 7,
          h: 9 + Math.random() * 10,
          rot: Math.random() * Math.PI * 2,
          vr: (Math.random() - 0.5) * 0.4,
          color: pickColor(),
          shape: Math.random() < 0.22 ? 'circle' : 'rect',
          sway: (Math.random() - 0.5) * 0.5,
          seed: Math.random() * 20,
          life: 70 + Math.random() * 48
        });
      }
      ensureLoop();
    }

    function rain(count) {
      if (prefersReducedMotion()) return;
      const total = count || 150;
      for (let i = 0; i < total; i += 1) {
        parts.push({
          x: Math.random() * window.innerWidth,
          y: -30 - Math.random() * window.innerHeight * 0.45,
          vx: (Math.random() - 0.5) * 2.4,
          vy: 2.2 + Math.random() * 4.2,
          g: 0.035,
          drag: 0.999,
          w: 6 + Math.random() * 8,
          h: 8 + Math.random() * 11,
          rot: Math.random() * Math.PI * 2,
          vr: (Math.random() - 0.5) * 0.28,
          color: pickColor(),
          shape: Math.random() < 0.2 ? 'circle' : 'rect',
          sway: 0.35,
          seed: Math.random() * 30,
          life: 260
        });
      }
      ensureLoop();
    }

    function clear() {
      parts = [];
      if (raf) {
        window.cancelAnimationFrame(raf);
        raf = 0;
      }
      ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);
    }

    return { resize, burst, rain, clear };
  })();

  /* ========================================================================
     交互事件
     ======================================================================== */

  async function handleAction(action, target, event) {
    switch (action) {
      case 'go-home': {
        if (state.screen === 'game') confirmQuit();
        else if (state.screen === 'library') closeLibrary();
        else if (state.screen !== 'home') goHomeDirect();
        break;
      }
      case 'open-library': {
        if (state.screen === 'library') closeLibrary();
        else if (state.screen === 'game') confirmQuit();
        else openLibrary();
        break;
      }
      case 'toggle-sound':
        toggleSound();
        break;
      case 'fullscreen':
        toggleFullscreen();
        break;
      case 'set-mode': {
        const value = target.dataset.value === 'challenge' ? 'challenge' : 'party';
        if (value === 'challenge' && !canChallenge(state.library)) break;
        state.settings.mode = value;
        Store.saveSettings(state.settings);
        Sound.click();
        renderHome();
        break;
      }
      case 'set-timer': {
        const value = Number(target.dataset.value);
        if (!window.APP_DEFAULTS.timers.includes(value)) break;
        state.settings.timers[effectiveMode()] = value;
        Store.saveSettings(state.settings);
        Sound.click();
        renderHome();
        break;
      }
      case 'set-count': {
        const value = Number(target.dataset.value);
        if (![0].concat(window.APP_DEFAULTS.counts).includes(value)) break;
        state.settings.count = value;
        Store.saveSettings(state.settings);
        Sound.click();
        renderHome();
        break;
      }
      case 'start':
        startGame();
        break;
      case 'next-hint':
        nextHint();
        break;
      case 'reveal':
        revealParty(false);
        break;
      case 'choose-option':
        chooseOption(Number(target.dataset.index));
        break;
      case 'next':
        nextQuestion();
        break;
      case 'quit':
        confirmQuit();
        break;
      case 'replay':
        startGame();
        break;
      case 'retry-wrong':
        retryWrong();
        break;
      case 'lib-select': {
        const id = target.dataset.id;
        if (!state.lib.isNew && id === state.lib.selectedId) break;
        guardDirty(() => selectLibraryRecord(id));
        break;
      }
      case 'lib-new': {
        guardDirty(startNewRecord);
        break;
      }
      case 'lib-cancel-new': {
        guardDirty(() => {
          state.lib.isNew = false;
          state.lib.dirty = false;
          const first = state.library[0] || null;
          state.lib.selectedId = first ? first.id : null;
          setDraftFromRecord(first);
          renderLibrary();
          window.scrollTo(0, 0);
        });
        break;
      }
      case 'lib-reset-draft': {
        if (!state.lib.dirty) break;
        openConfirm({
          eyebrow: '还原修改',
          title: '还原到上次保存的样子？',
          body: '刚才填写但还没保存的内容会被清空。',
          confirmText: '还原修改',
          cancelText: '继续编辑',
          onConfirm: resetDraft
        });
        break;
      }
      case 'lib-delete':
        requestDeleteRecord();
        break;
      case 'lib-restore':
        requestRestoreDemo();
        break;
      case 'lib-export':
        exportLibrary();
        break;
      case 'lib-import':
        els.importFile.click();
        break;
      case 'clear-now':
        resetNowPhoto();
        break;
      case 'confirm-ok': {
        const cb = confirmCallback;
        confirmCallback = null;
        if (els.confirm.open) els.confirm.close();
        if (cb) {
          try {
            await cb();
          } catch (err) {
            showToast(err.message || '操作失败，请稍后再试', 'error');
          }
        }
        break;
      }
      case 'confirm-cancel':
        closeConfirm();
        break;
      default:
        break;
    }
  }

  function onDocumentClick(event) {
    const target = event.target.closest ? event.target.closest('[data-action]') : null;
    if (!target) return;
    if (target.disabled) return;
    const action = target.dataset.action;
    Sound.unlock();
    if (action === 'confirm-ok' || action === 'confirm-cancel') {
      event.preventDefault();
    }
    Promise.resolve(handleAction(action, target, event)).catch((err) => {
      showToast(err && err.message ? err.message : '操作出了点问题，请再试一次', 'error');
    });
  }

  function onDocumentChange(event) {
    const id = event.target && event.target.id;
    if (id === 'childPhotoInput') {
      const file = event.target.files && event.target.files[0];
      event.target.value = '';
      handlePhotoFile('child', file);
    } else if (id === 'nowPhotoInput') {
      const file = event.target.files && event.target.files[0];
      event.target.value = '';
      handlePhotoFile('now', file);
    } else if (id === 'eventTitleInput') {
      const value = Store.cleanText(event.target.value, 40) || window.APP_DEFAULTS.eventTitle;
      state.settings.eventTitle = value;
      Store.saveSettings(state.settings);
      event.target.value = value;
      showToast('联欢会抬头已更新', 'success');
    } else if (event.target === els.importFile) {
      handleImportFile();
    }
  }

  function onDocumentInput(event) {
    if (event.target && event.target.closest && event.target.closest('#recordForm')) {
      if (event.target.id === 'fieldName') event.target.classList.remove('is-invalid');
      markDirty();
    }
  }

  function onDocumentKeydown(event) {
    if (els.confirm.open) return;

    const active = document.activeElement;
    const tag = active ? active.tagName : '';
    const typing = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || (active && active.isContentEditable);
    if (typing) return;

    const key = event.key;
    const lower = key.toLowerCase();
    const mod = event.ctrlKey || event.metaKey || event.altKey;

    if (!mod && lower === 'm') {
      event.preventDefault();
      toggleSound();
      return;
    }
    if (!mod && lower === 'f') {
      event.preventDefault();
      toggleFullscreen();
      return;
    }
    if (key === 'Escape') {
      if (state.screen === 'library') {
        event.preventDefault();
        closeLibrary();
      } else if (state.screen === 'game') {
        event.preventDefault();
        confirmQuit();
      } else if (state.screen === 'result') {
        event.preventDefault();
        goHomeDirect();
      }
      return;
    }

    if (state.screen === 'game' && state.game) {
      const g = state.game;
      if (g.phase === 'question' && g.mode === 'challenge' && /^[1-4]$/.test(key)) {
        event.preventDefault();
        chooseOption(Number(key) - 1);
        return;
      }
      if (g.phase === 'question' && g.mode === 'party' && !mod && (lower === 'h' || lower === 'r')) {
        event.preventDefault();
        if (lower === 'h') nextHint();
        else revealParty(false);
        return;
      }
    }

    const onControl = tag === 'BUTTON' || tag === 'A';
    if (onControl) return;

    if (state.screen === 'home') {
      if (key === ' ' || key === 'Enter') {
        event.preventDefault();
        startGame();
      }
      return;
    }

    if (state.screen === 'game' && state.game) {
      const g = state.game;
      if (key === ' ' || key === 'Enter') {
        if (g.phase === 'revealed') {
          event.preventDefault();
          nextQuestion();
        } else if (g.mode === 'party') {
          event.preventDefault();
          revealParty(false);
        } else {
          event.preventDefault();
        }
      }
    }
  }

  function bindEvents() {
    document.addEventListener('click', onDocumentClick);
    document.addEventListener('change', onDocumentChange);
    document.addEventListener('input', onDocumentInput);
    document.addEventListener('keydown', onDocumentKeydown);
    document.addEventListener('submit', (event) => {
      if (event.target && event.target.id === 'recordForm') {
        event.preventDefault();
        handleSaveRecord();
      }
    });
    document.addEventListener('fullscreenchange', updateHeader);

    window.addEventListener('resize', () => {
      Confetti.resize();
    });

    els.confirm.addEventListener('click', (event) => {
      if (event.target === els.confirm) closeConfirm();
    });
    els.confirm.addEventListener('cancel', () => {
      confirmCallback = null;
    });

    document.addEventListener('error', (event) => {
      const el = event.target;
      if (!el || el.tagName !== 'IMG') return;
      if (el.classList.contains('photo-img')) {
        el.style.visibility = 'hidden';
        const fallback = el.parentElement ? el.parentElement.querySelector('.photo-fallback') : null;
        if (fallback) fallback.hidden = false;
      } else {
        el.style.visibility = 'hidden';
      }
    }, true);
  }

  /* ---------- 照片预热：后台把 30 张童年照下载成 Blob 缓存，整场活动轮到哪张都秒开 ---------- */
  const photoBlobUrls = new Map();
  const photoLoading = new Set();
  const photoQueue = [];
  let photoActive = 0;

  function photoSrc(record) {
    const p = record && record.photo;
    if (!p) return '';
    return photoBlobUrls.get(p) || p;
  }

  function loadPhotoBlob(src) {
    if (photoLoading.has(src) || photoBlobUrls.has(src)) return;
    photoLoading.add(src);
    photoActive += 1;
    fetch(src, { cache: 'force-cache' })
      .then((res) => {
        if (!res.ok) throw new Error('http ' + res.status);
        return res.blob();
      })
      .then((blob) => {
        if (blob.size < 512) throw new Error('empty');
        const url = URL.createObjectURL(blob);
        photoBlobUrls.set(src, url);
        // 页面上已经渲染出来的同一张图，如果还在用网络地址，立刻换成 Blob 地址
        document.querySelectorAll('img').forEach((img) => {
          if (img.getAttribute('src') === src) img.src = url;
        });
      })
      .catch(() => {})
      .then(() => {
        photoLoading.delete(src);
        photoActive -= 1;
        pumpPhotos();
      });
  }

  function pumpPhotos() {
    while (photoActive < 4 && photoQueue.length) {
      const src = photoQueue.shift();
      if (photoBlobUrls.has(src) || photoLoading.has(src)) continue;
      loadPhotoBlob(src);
    }
  }

  function prefetchPhotos(list) {
    (list || []).forEach((item) => {
      const src = item && item.photo;
      if (typeof src !== 'string' || !src) return;
      if (!/^assets\/classmates\//.test(src)) return;   // 只预热内置班级照片；本机自定义照片（dataURL）本来就在本地
      if (photoBlobUrls.has(src) || photoLoading.has(src) || photoQueue.indexOf(src) !== -1) return;
      photoQueue.push(src);
    });
    pumpPhotos();
  }

  // 出题时如果这张照片还没轮到大缓存，把它插到队首优先下载
  function prioritizePhoto(src) {
    if (typeof src !== 'string' || !src) return;
    if (photoBlobUrls.has(src) || photoLoading.has(src)) return;
    const i = photoQueue.indexOf(src);
    if (i > 0) { photoQueue.splice(i, 1); photoQueue.unshift(src); }
    else if (i === -1) { photoQueue.unshift(src); }
    pumpPhotos();
  }

  /* ========================================================================
     启动
     ======================================================================== */

  async function init() {
    bindEvents();
    Confetti.resize();
    try {
      state.library = await Store.loadLibrary();
    } catch (err) {
      state.library = Store.clone(window.DEMO_CLASSMATES);
    }
    // 旧版示例萌娃（demo-01…demo-08）若以前保存在过浏览器里，自动换成内置的全班名单
    if (state.library.length && state.library.every((item) => /^demo-\d+$/.test(item.id))) {
      state.library = Store.clone(window.DEMO_CLASSMATES);
      try { await Store.saveLibrary(state.library); } catch (err) {}
    }
    // 兼容旧数据：浏览器里曾保存过的名单如果还指向旧 .jpg，自动改用新的 .webp
    state.library.forEach((item) => {
      if (item && typeof item.photo === 'string') {
        const m = /^assets\/classmates\/(c\d+)\.jpg(?:\?.*)?$/.exec(item.photo);
        if (m) item.photo = 'assets/classmates/' + m[1] + '.webp';
      }
    });
    render();
    // 空闲时把全部童年照提前载入（总大小约 1.4MB），答题切换时不用再等网络
    const warmPhotos = () => prefetchPhotos(state.library);
    if (window.requestIdleCallback) window.requestIdleCallback(warmPhotos, { timeout: 1500 });
    else window.setTimeout(warmPhotos, 300);
  }

  init();
})();
