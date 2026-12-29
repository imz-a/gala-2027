/* 猜歌音频源自动测速：线上访问 GitHub Pages 时挑最快的源；本地 / 离线保持相对路径 */
(function () {
  'use strict';
  var ROOTS = {
    gcore: 'https://gcore.jsdelivr.net/gh/imz-a/gala-2027@main/games/guess/',
    jsdelivr: 'https://cdn.jsdelivr.net/gh/imz-a/gala-2027@main/games/guess/'
  };
  window.GUESS_AUDIO_BASE = '';

  if (!/(^|\.)github\.io$/.test(location.hostname) || typeof fetch !== 'function') return;

  var probeFile = 'audio/s001.m4a';
  function one(base, timeout) {
    return new Promise(function (resolve) {
      var ctrl = window.AbortController ? new AbortController() : null;
      var t0 = performance.now();
      var done = false;
      function fin(ok) {
        if (done) return;
        done = true;
        clearTimeout(timer);
        resolve({ base: base, ok: ok, ms: ok ? performance.now() - t0 : 1e9 });
      }
      var timer = setTimeout(function () { if (ctrl) ctrl.abort(); fin(false); }, timeout);
      fetch(base + probeFile, {
        headers: { Range: 'bytes=0-65535' },
        cache: 'no-store',
        signal: ctrl ? ctrl.signal : undefined
      }).then(function (r) {
        if (!r.ok) throw new Error('http');
        return r.arrayBuffer();
      }).then(function () { fin(true); }).catch(function () { fin(false); });
    });
  }

  Promise.all([one('', 2500), one(ROOTS.gcore, 2500), one(ROOTS.jsdelivr, 2500)]).then(function (res) {
    res.sort(function (a, b) {
      if (a.ok !== b.ok) return a.ok ? -1 : 1;
      return a.ms - b.ms;
    });
    window.GUESS_AUDIO_BASE = res[0].ok ? res[0].base : '';
  }).catch(function () {});
})();
