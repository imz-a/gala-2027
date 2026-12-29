/* 童年照相馆 · 本地数据层（设置、素材库、图片压缩、导入导出校验） */
(function () {
  'use strict';

  const DB_NAME = 'childhood-photo-studio';
  const DB_VERSION = 1;
  const DB_STORE = 'kv';
  const LS_SETTINGS = 'cg_settings_v1';
  const LS_LIBRARY = 'cg_library_v1';
  const ALLOWED_TIMERS = [0, 15, 30];
  const ALLOWED_COUNTS = [0, 5, 8, 10];
  const MAX_PHOTO_CHARS = 4_000_000;

  let dbPromise = null;
  let dbAvailable = null;

  function clone(value) {
    return JSON.parse(JSON.stringify(value));
  }

  function getDefaults() {
    return {
      mode: 'party',
      timers: { party: 0, challenge: 30 },
      count: 0,
      sound: true,
      eventTitle: window.APP_DEFAULTS.eventTitle
    };
  }

  function lsGet(key) {
    try {
      const raw = window.localStorage.getItem(key);
      return raw ? JSON.parse(raw) : null;
    } catch (err) {
      return null;
    }
  }

  function lsSet(key, value) {
    try {
      window.localStorage.setItem(key, JSON.stringify(value));
      return true;
    } catch (err) {
      return false;
    }
  }

  function lsRemove(key) {
    try {
      window.localStorage.removeItem(key);
    } catch (err) {
      /* ignore */
    }
  }

  function openDB() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve, reject) => {
      if (!('indexedDB' in window)) {
        reject(new Error('IndexedDB unavailable'));
        return;
      }
      let req;
      try {
        req = window.indexedDB.open(DB_NAME, DB_VERSION);
      } catch (err) {
        reject(err);
        return;
      }
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(DB_STORE)) db.createObjectStore(DB_STORE);
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error || new Error('IndexedDB open failed'));
      req.onblocked = () => reject(new Error('IndexedDB blocked'));
    });
    return dbPromise;
  }

  async function dbGet(key) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(DB_STORE, 'readonly');
      const req = tx.objectStore(DB_STORE).get(key);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error || new Error('IndexedDB read failed'));
    });
  }

  async function dbSet(key, value) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(DB_STORE, 'readwrite');
      tx.objectStore(DB_STORE).put(value, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error('IndexedDB write failed'));
      tx.onabort = () => reject(tx.error || new Error('IndexedDB write aborted'));
    });
  }

  function generateId() {
    return 'c_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  }

  function cleanText(value, maxLength) {
    return String(value == null ? '' : value).replace(/\s+/g, ' ').trim().slice(0, maxLength || 200);
  }

  function isSafeImageSrc(src) {
    if (typeof src !== 'string') return false;
    const s = src.trim();
    if (!s) return false;
    if (/^data:image\/(png|jpe?g|webp|gif);base64,[a-z0-9+/=\s]+$/i.test(s)) {
      return s.length <= MAX_PHOTO_CHARS;
    }
    if (/^(\.\/)?assets\/[a-z0-9_\-\/]+\.(png|jpe?g|webp|gif)$/i.test(s) && !s.includes('..')) {
      return true;
    }
    return false;
  }

  function sanitizeRecord(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const name = cleanText(raw.name, 12);
    const photo = typeof raw.photo === 'string' ? raw.photo.trim() : '';
    if (!name || !isSafeImageSrc(photo)) return null;
    const nowPhotoRaw = typeof raw.nowPhoto === 'string' ? raw.nowPhoto.trim() : '';
    const nowPhoto = nowPhotoRaw && isSafeImageSrc(nowPhotoRaw) ? nowPhotoRaw : '';
    const hintsRaw = Array.isArray(raw.hints) ? raw.hints : [];
    const hints = [0, 1, 2].map((i) => cleanText(hintsRaw[i], 80));
    const ageNum = typeof raw.age === 'number' ? String(raw.age) : raw.age;
    return {
      id: typeof raw.id === 'string' && /^[a-zA-Z0-9_\-]{3,60}$/.test(raw.id) ? raw.id : generateId(),
      demo: raw.demo === true,
      name,
      age: cleanText(ageNum, 8),
      photo,
      nowPhoto,
      hints,
      funFact: cleanText(raw.funFact, 160)
    };
  }

  function normalizeSettings(raw) {
    const defaults = getDefaults();
    if (!raw || typeof raw !== 'object') return defaults;
    const timers = raw.timers && typeof raw.timers === 'object' ? raw.timers : {};
    const count = Number(raw.count);
    return {
      mode: raw.mode === 'challenge' ? 'challenge' : 'party',
      timers: {
        party: ALLOWED_TIMERS.includes(Number(timers.party)) ? Number(timers.party) : defaults.timers.party,
        challenge: ALLOWED_TIMERS.includes(Number(timers.challenge)) ? Number(timers.challenge) : defaults.timers.challenge
      },
      count: ALLOWED_COUNTS.includes(count) ? count : 0,
      sound: raw.sound !== false,
      eventTitle: cleanText(raw.eventTitle, 40) || defaults.eventTitle
    };
  }

  const Store = {
    generateId,
    clone,
    cleanText,
    isSafeImageSrc,
    sanitizeRecord,

    getDefaults,

    loadSettings() {
      return normalizeSettings(lsGet(LS_SETTINGS));
    },

    saveSettings(settings) {
      const normalized = normalizeSettings(settings);
      lsSet(LS_SETTINGS, normalized);
      return normalized;
    },

    async loadLibrary() {
      try {
        if (dbAvailable !== false) {
          try {
            const row = await dbGet('library');
            dbAvailable = true;
            if (row && Array.isArray(row.items)) return sanitizeLibrary(row.items).items;
          } catch (err) {
            dbAvailable = false;
          }
        }
      } catch (err) {
        dbAvailable = false;
      }
      const fallback = lsGet(LS_LIBRARY);
      if (fallback && Array.isArray(fallback.items)) return sanitizeLibrary(fallback.items).items;
      return clone(window.DEMO_CLASSMATES);
    },

    async saveLibrary(items) {
      const payload = { version: 1, savedAt: Date.now(), items: clone(items) };
      if (dbAvailable !== false) {
        try {
          await dbSet('library', payload);
          dbAvailable = true;
          lsRemove(LS_LIBRARY);
          return true;
        } catch (err) {
          throw new Error('浏览器存储空间不足，素材没有保存成功。请先导出素材包备份，或删掉部分照片后再试。');
        }
      }
      if (lsSet(LS_LIBRARY, payload)) return true;
      throw new Error('浏览器存储空间不足，素材没有保存成功。请先导出素材包备份，或删掉部分照片后再试。');
    },

    async resetLibrary() {
      const items = clone(window.DEMO_CLASSMATES);
      await this.saveLibrary(items);
      return items;
    },

    readImageFile(file, maxSize, quality) {
      maxSize = maxSize || 900;
      quality = quality == null ? 0.82 : quality;
      return new Promise((resolve, reject) => {
        if (!file) {
          reject(new Error('没有选择图片'));
          return;
        }
        if (file.type && !file.type.startsWith('image/')) {
          reject(new Error('请选择 JPG、PNG 或 WebP 图片'));
          return;
        }
        const reader = new FileReader();
        reader.onerror = () => reject(new Error('图片读取失败，请换一张试试'));
        reader.onload = () => {
          const img = new Image();
          img.onload = () => {
            try {
              const nw = img.naturalWidth || img.width;
              const nh = img.naturalHeight || img.height;
              if (!nw || !nh) throw new Error('empty image');
              const scale = Math.min(1, maxSize / Math.max(nw, nh));
              const w = Math.max(1, Math.round(nw * scale));
              const h = Math.max(1, Math.round(nh * scale));
              const canvas = document.createElement('canvas');
              canvas.width = w;
              canvas.height = h;
              const ctx = canvas.getContext('2d');
              ctx.fillStyle = '#FFF9EC';
              ctx.fillRect(0, 0, w, h);
              ctx.imageSmoothingEnabled = true;
              ctx.imageSmoothingQuality = 'high';
              ctx.drawImage(img, 0, 0, w, h);
              resolve(canvas.toDataURL('image/jpeg', quality));
            } catch (err) {
              reject(new Error('图片处理失败，请换一张 JPG / PNG / WebP 图片'));
            }
          };
          img.onerror = () => reject(new Error('这张图片无法识别，请换成 JPG / PNG / WebP 格式'));
          img.src = reader.result;
        };
        reader.readAsDataURL(file);
      });
    },

    validateImport(data) {
      let rawItems = null;
      if (Array.isArray(data)) rawItems = data;
      else if (data && typeof data === 'object' && Array.isArray(data.items)) rawItems = data.items;
      if (!rawItems) throw new Error('这不是有效的素材包文件');
      if (!rawItems.length) throw new Error('素材包里没有任何同学记录');
      if (rawItems.length > 100) throw new Error('素材包最多支持 100 位同学');
      const items = [];
      const seenIds = new Set();
      let skipped = 0;
      rawItems.forEach((raw) => {
        const record = sanitizeRecord(raw);
        if (!record) {
          skipped += 1;
          return;
        }
        if (seenIds.has(record.id)) record.id = generateId();
        seenIds.add(record.id);
        items.push(record);
      });
      if (!items.length) throw new Error('素材包里没有可用的同学记录（需要姓名和照片）');
      return { items, skipped };
    },

    makeExportPayload(items) {
      return {
        app: 'childhood-photo-studio',
        version: 1,
        exportedAt: new Date().toISOString(),
        items: clone(items)
      };
    }
  };

  function sanitizeLibrary(items) {
    const list = [];
    let skipped = 0;
    items.forEach((raw) => {
      const record = sanitizeRecord(raw);
      if (record) list.push(record);
      else skipped += 1;
    });
    return { items: list, skipped };
  }

  window.Store = Store;
})();
