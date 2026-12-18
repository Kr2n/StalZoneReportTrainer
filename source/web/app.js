/* ==========================================================================
   StalZone Report Trainer — application controller (desktop edition)
   All screens live in index.html; this file wires them to RTCore + RTBridge.
   ========================================================================== */
(function (global) {
  'use strict';

  const Core = global.RTCore;
  const Bridge = global.RTBridge;

  const $ = function (id) { return document.getElementById(id); };
  const $$ = function (selector, root) { return Array.prototype.slice.call((root || document).querySelectorAll(selector)); };
  const now = function () { return (global.performance && global.performance.now) ? global.performance.now() : Date.now(); };

  const CREATE_RUN_IDS = {
    name: 'create-run-name',
    countdown: 'create-run-countdown',
    block: 'create-run-require-block',
    reasons: 'create-run-reasons'
  };

  const state = {
    boot: null,
    db: null,
    files: {},
    settings: null,
    profile: null,
    customOpponents: [],
    avatarsByName: {},
    defaultAvatarUrl: '',
    wallpapers: [],
    soundPacks: [],
    paths: {},
    warnings: [],
    activeMode: null,
    activeOpponent: null,
    fightStats: null,
    reportSent: false,
    reason: '',
    blocked: false,
    startTime: 0,
    elapsed: 0,
    respawnLeft: 0,
    giveUpLeft: 0,
    autoLeft: 0,
    autoStarted: false,
    screen: 'menu',
    settingsTab: 'appearance',
    trainingSettingsOpen: false,
    pendingArchive: null,
    customItemRow: null,
    busy: false,
    pendingAvatar: null,
    editingOpponentId: null,
    opponentLoadoutPreview: {},
    lastResult: null,
    selfTestRunning: false,
    errors: [],
    audioCache: Object.create(null),
    taglineTimer: null,
    saveTimer: null,
    dialogResolve: null,
    toastTimers: []
  };

  const timers = { countdown: null, respawn: null, auto: null, stopwatch: null };

  // --- small utilities -----------------------------------------------------

  function setText(id, text) {
    const el = $(id);
    if (el) el.textContent = text === null || text === undefined ? '' : String(text);
  }

  function setValue(id, value) {
    const el = $(id);
    if (el) el.value = value === null || value === undefined ? '' : String(value);
  }

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function formatNumber(value) {
    return String(value).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
  }

  function showToast(message, type, timeout) {
    const container = $('toast-container');
    if (!container) return;
    const toast = el('div', 'toast ' + (type || 'success'), message);
    container.appendChild(toast);
    const life = typeof timeout === 'number' ? timeout : (type === 'error' ? 5200 : 3200);
    const timer = setTimeout(function () {
      toast.classList.add('leaving');
      setTimeout(function () {
        if (toast.parentNode) toast.parentNode.removeChild(toast);
      }, 260);
    }, life);
    state.toastTimers.push(timer);
    if (state.toastTimers.length > 30) state.toastTimers.shift();
  }

  function showError(err, prefix) {
    const message = err && err.message ? err.message : String(err);
    console.error(prefix || 'Ошибка', err);
    showToast((prefix ? prefix + ': ' : '') + message, 'error');
  }

  function showDialog(options) {
    return new Promise(function (resolve) {
      if (state.dialogResolve) {
        const previous = state.dialogResolve;
        state.dialogResolve = null;
        previous(null);
      }
      state.dialogResolve = resolve;
      const modal = $('modal-dialog');
      if (!modal) { resolve(null); return; }
      setText('dialog-title', options.title || 'Подтверждение');
      setText('dialog-message', options.message || '');
      const input = $('dialog-input');
      const ok = modal.querySelector('[data-action="dialog-ok"]');
      if (input) {
        input.style.display = options.input ? '' : 'none';
        input.value = options.value || '';
      }
      if (ok) ok.textContent = options.okText || (options.input ? 'Сохранить' : 'Да');
      modal.classList.add('active');
      if (options.input && input) setTimeout(function () { input.focus(); input.select(); }, 30);
    });
  }

  function closeDialog(value) {
    const modal = $('modal-dialog');
    if (modal) modal.classList.remove('active');
    const resolve = state.dialogResolve;
    state.dialogResolve = null;
    if (resolve) resolve(value);
  }

  function showConfirm(message, title) {
    if (state.selfTestRunning) return Promise.resolve(true);
    return showDialog({ message: message, title: title || 'Подтверждение' })
      .then(function (value) { return value === true; });
  }

  function showPrompt(message, title, value) {
    if (state.selfTestRunning) return Promise.resolve('SelfTest Theme');
    return showDialog({ message: message, title: title || 'Ввод', input: true, value: value || '' })
      .then(function (result) { return typeof result === 'string' ? result : null; });
  }

  function setStatus(text) {
    setText('load-status', 'Статус: ' + text);
  }

  function fitStage() {
    const stage = $('stage');
    if (!stage) return;
    const fit = Math.min(global.innerWidth / 1280, global.innerHeight / 720);
    const ui = state.settings ? Core.clamp(state.settings.uiScale || 100, 70, 100) / 100 : 1;
    stage.style.transform = 'translate(-50%, -50%) scale(' + (fit * ui) + ')';
  }

  function applyDisplaySettings() {
    if (!state.settings) return;
    const crtOff = state.settings.crtEnabled === false;
    document.body.classList.toggle('crt-off', crtOff);
    const fit = state.settings.wallpaperFit === 'contain' ? 'contain' : 'cover';
    const overlay = $('wallpaper-overlay');
    if (overlay) {
      overlay.style.backgroundSize = fit;
      overlay.style.backgroundRepeat = 'no-repeat';
    }
    const video = $('wallpaper-video');
    if (video) video.style.objectFit = fit;
    const blur = Core.clamp(state.settings.wallpaperBlur || 0, 0, 20);
    const brightness = Core.clamp(state.settings.wallpaperBrightness || 80, 30, 150);
    document.documentElement.style.setProperty('--wallpaper-blur', blur + 'px');
    document.documentElement.style.setProperty('--wallpaper-brightness', String(brightness / 100));
    const modalScale = Core.clamp(state.settings.uiScale || 100, 70, 100) / 100;
    document.documentElement.style.setProperty('--modal-scale', String(modalScale));
    const blurInput = $('wallpaper-blur');
    if (blurInput) blurInput.value = String(blur);
    const blurLabel = $('wallpaper-blur-value');
    if (blurLabel) blurLabel.textContent = blur + ' px';
    const brightnessInput = $('wallpaper-brightness');
    if (brightnessInput) brightnessInput.value = String(brightness);
    const brightnessLabel = $('wallpaper-brightness-value');
    if (brightnessLabel) brightnessLabel.textContent = brightness + '%';
    const slider = $('ui-scale');
    if (slider) slider.value = String(state.settings.uiScale);
    const label = $('ui-scale-value');
    if (label) label.textContent = state.settings.uiScale + '%';
    const wallpaper = $('wallpaper-fit');
    if (wallpaper) wallpaper.value = fit;
    const crt = $('setting-crt');
    if (crt) crt.checked = !crtOff;
    fitStage();
  }

  function saveSettings() {
    if (!state.settings) return;
    clearTimeout(state.saveTimer);
    state.saveTimer = setTimeout(function () {
      try {
        const res = Bridge.saveSettings(JSON.stringify(state.settings));
        if (res && res.ok === false) console.warn('saveSettings:', res.message);
      } catch (e) {
        console.warn('saveSettings failed', e);
      }
    }, 120);
  }

  function saveSettingsNow() {
    clearTimeout(state.saveTimer);
    state.saveTimer = null;
    if (!state.settings) return;
    try { Bridge.saveSettings(JSON.stringify(state.settings)); } catch (e) { console.warn(e); }
  }

  function saveProfile() {
    if (!state.profile) return;
    try {
      const res = Bridge.saveProfile(JSON.stringify(state.profile));
      if (res && res.ok === false) console.warn('saveProfile:', res.message);
    } catch (e) {
      console.warn('saveProfile failed', e);
    }
  }

  // --- bootstrap -----------------------------------------------------------

  function parseCustomOpponent(raw) {
    if (!raw || !raw.toml) return null;
    let doc;
    try { doc = Core.parseToml(raw.toml); } catch (e) { return null; }
    const opp = (doc && doc.opponent) || doc || {};
    const custom = Core.opponentFromCustom({
      id: raw.id || raw.file || opp.name,
      name: opp.name,
      faction: opp.faction,
      suit: { name: opp.suit, level: opp.suit_level, quality: opp.suit_quality },
      weapon: { name: opp.weapon, level: opp.weapon_level },
      container: opp.container,
      container_quality: opp.container_quality,
      cause: opp.cause,
      buffs: opp.buffs,
      buff_qualities: opp.buff_qualities,
      weapon_variants: opp.weapon_variants,
      loadout_variants: opp.loadout_variants,
      weapon_mode: opp.weapon_mode,
      weapon_rarity: opp.weapon_rarity,
      weapon_quality: opp.weapon_quality,
      avatarUrl: raw.avatarUrl || '',
      userCustom: raw.userCustom === true
    });
    if (!custom) return null;
    custom.file = raw.file || '';
    custom.userCustom = raw.userCustom === true;
    return custom;
  }

  function buildSoundPacks(rawPacks) {
    const packs = [];
    (rawPacks || []).forEach(function (raw) {
      let doc = {};
      try { doc = Core.parseToml(raw.toml || ''); } catch (e) { doc = {}; }
      const soundsDoc = doc.sounds && typeof doc.sounds === 'object' ? doc.sounds : {};
      const sounds = {};
      Object.keys(soundsDoc).forEach(function (key) {
        const fileName = String(soundsDoc[key] || '').replace(/\\/g, '/').split('/').pop();
        if (raw.files && raw.files[fileName]) sounds[key] = raw.files[fileName];
      });
      packs.push({
        id: raw.id,
        name: doc.name || raw.name || raw.id,
        sounds: sounds
      });
    });
    return packs;
  }

  function ensureActiveSoundPack() {
    if (!state.soundPacks.length) {
      state.soundPacks = [{ id: 'Default', name: 'Стандартный пак звуков', sounds: {} }];
    }
    if (!state.soundPacks.some(function (p) { return p.id === state.settings.activeSoundPackId; })) {
      state.settings.activeSoundPackId = state.soundPacks[0].id;
    }
  }

  function applyBootstrap(payload, options) {
    if (!payload) throw new Error('Приложение не вернуло данные');
    const opts = options || {};
    state.boot = payload;

    if (!opts.keepLocal) {
      state.settings = Core.normalizeSettings(payload.settings || Core.DEFAULT_SETTINGS);
      if (state.settings.activeThemeId === '__light') {
        state.settings.activeThemeId = '__dark';
        state.settings.themeColors = Object.assign({}, Core.DEFAULT_THEME_COLORS);
      }
      state.profile = Core.normalizeProfile(payload.profile || Core.DEFAULT_PROFILE);
    }
    if (!state.settings) state.settings = Core.normalizeSettings(Core.DEFAULT_SETTINGS);
    if (!state.profile) state.profile = Core.normalizeProfile(Core.DEFAULT_PROFILE);

    state.files = payload.files || {};
    state.db = Core.buildDatabase(state.files);
    state.standardPools = Core.parseStandardPools(payload.standardPools);
    state.wallpapers = (Array.isArray(payload.wallpapers) ? payload.wallpapers : []).map(function (item) {
      if (typeof item === 'string') return { id: item, url: item, name: 'wallpaper', custom: false };
      return item;
    }).filter(function (item) { return item && item.url; });
    state.avatarsByName = payload.avatars || {};
    state.defaultAvatarUrl = payload.defaultAvatarUrl || '';
    state.paths = payload.paths || {};
    state.warnings = Array.isArray(payload.warnings) ? payload.warnings : [];
    state.customOpponents = (payload.customOpponents || []).map(parseCustomOpponent).filter(Boolean);
    state.soundPacks = buildSoundPacks(payload.soundPacks);
    ensureActiveSoundPack();
    if (state.settings.wallpaperMode !== 'random' &&
        !state.wallpapers.some(function (item) { return item.id === state.settings.wallpaperMode; })) {
      state.settings.wallpaperMode = 'random';
    }

    applyTheme();
    updateTimerPositionClass();
    populateStaticLists();
    renderLobbyProfile();
    renderSettingsScreen();
    renderCustomOpponentsList();
    updateAppInfo();
    applyRandomWallpaper();
    warmAudioCache();

    if (!opts.keepLocal && state.warnings.length && !opts.silentWarnings) {
      state.warnings.slice(0, 3).forEach(function (warning) {
        showToast(warning, 'info', 6000);
      });
    }
    console.info('DB loaded:', {
      weapons: state.db.weapons.length,
      reasons: state.db.reasons.length,
      opponents: state.customOpponents.length,
      sounds: state.soundPacks.length
    });
  }

  function updateAppInfo() {
    setText('app-version', 'v' + Core.APP_VERSION);
    const paths = state.paths || {};
    const parts = [];
    const userRoot = paths.user ? String(paths.user).replace(/[\\/]+$/, '') : '';
    if (userRoot) parts.push('UserData: ' + userRoot);
    setText('paths-info', parts.length ? parts.join('\n') : 'Демо-режим: файлы не используются');
    const db = state.db || { reasons: [], weapons: [], customOpponents: [] };
    const reasonsWord = Core.pluralRu(db.reasons.length, 'причина', 'причины', 'причин');
    const opponentsWord = Core.pluralRu(state.customOpponents.length, 'кастомный противник', 'кастомных противника', 'кастомных противников');
    const packsWord = Core.pluralRu(state.soundPacks.length, 'пак звука', 'пака звука', 'паков звука');
    setStatus('данные загружены — ' + db.reasons.length + ' ' + reasonsWord + ', ' +
      state.customOpponents.length + ' ' + opponentsWord + ', ' + state.soundPacks.length + ' ' + packsWord);
  }

  function selectedWallpaper() {
    if (!state.settings || state.settings.wallpaperMode === 'random') return null;
    const list = state.wallpapers || [];
    return list.find(function (item) { return item.id === state.settings.wallpaperMode; }) || null;
  }

  function isVideoUrl(url) {
    return /\.(webm|mp4|m4v|ogv)(\?|#|$)/i.test(String(url || ''));
  }

  function setAvatarMedia(img, video, url, fallback) {
    if (!img) return;
    if (video && isVideoUrl(url)) {
      img.style.display = 'none';
      video.style.display = 'block';
      video.onerror = function () {
        video.onerror = null;
        video.style.display = 'none';
        if (fallback) {
          img.src = fallback;
          img.style.display = 'block';
        }
      };
      video.src = url;
      video.play().catch(function () { /* autoplay error */ });
      return;
    }
    if (video) {
      video.pause();
      video.removeAttribute('src');
      video.load();
      video.style.display = 'none';
    }
    img.onerror = function () {
      img.onerror = null;
      if (fallback && img.src !== fallback) img.src = fallback;
    };
    img.src = url;
    img.style.display = 'block';
  }

  function setWallpaperMedia(url) {
    const overlay = $('wallpaper-overlay');
    const video = $('wallpaper-video');
    if (!overlay) return;
    if (isVideoUrl(url)) {
      if (video) {
        video.style.display = 'block';
        video.onerror = function () {
          video.style.display = 'none';
          overlay.className = 'default-wallpaper';
          overlay.style.backgroundImage = 'none';
        };
        video.src = url;
        video.play().catch(function () { /* autoplay error */ });
      }
      overlay.style.backgroundImage = 'none';
      overlay.className = '';
    } else {
      if (video) {
        video.pause();
        video.removeAttribute('src');
        video.load();
        video.style.display = 'none';
      }
      overlay.style.backgroundImage = "url('" + String(url).replace(/'/g, "\\'") + "')";
      overlay.className = '';
    }
  }

  function applyRandomWallpaper() {
    const overlay = $('wallpaper-overlay');
    if (!overlay) return;
    const list = state.wallpapers || [];
    const video = $('wallpaper-video');
    if (!Array.isArray(list) || !list.length) {
      if (video) {
        video.pause();
        video.removeAttribute('src');
        video.load();
        video.style.display = 'none';
      }
      overlay.style.backgroundImage = 'none';
      overlay.className = 'default-wallpaper';
      return;
    }
    const fixed = selectedWallpaper();
    const chosen = fixed || list[Math.floor(Math.random() * list.length)];
    setWallpaperMedia(chosen.url);
  }

  function renderWallpaperGrid() {
    const grid = $('wallpaper-grid');
    if (!grid || !state.settings) return;
    grid.innerHTML = '';

    const randomTile = el('div', 'wallpaper-tile random-tile' + (state.settings.wallpaperMode === 'random' ? ' active' : ''));
    randomTile.dataset.action = 'select-wallpaper';
    randomTile.dataset.id = 'random';
    randomTile.title = 'Случайные обои при каждом переходе в меню';
    randomTile.appendChild(el('span', 'random-icon', '🎲'));
    randomTile.appendChild(el('span', '', 'Случайно'));
    grid.appendChild(randomTile);

    (state.wallpapers || []).forEach(function (item) {
      const tile = el('div', 'wallpaper-tile' + (state.settings.wallpaperMode === item.id ? ' active' : ''));
      tile.dataset.action = 'select-wallpaper';
      tile.dataset.id = item.id;
      tile.title = item.name;
      if (isVideoUrl(item.url)) {
        const video = document.createElement('video');
        video.src = item.url;
        video.muted = true;
        video.loop = true;
        video.autoplay = true;
        video.playsInline = true;
        tile.appendChild(video);
      } else {
        const image = document.createElement('img');
        image.src = item.url;
        image.alt = item.name;
        image.loading = 'lazy';
        tile.appendChild(image);
      }
      tile.appendChild(el('span', 'wallpaper-name', item.name));
      if (item.custom) {
        const remove = el('button', 'wallpaper-delete', '×');
        remove.type = 'button';
        remove.title = 'Удалить обои';
        remove.dataset.action = 'delete-wallpaper';
        remove.dataset.id = item.id;
        tile.appendChild(remove);
      }
      grid.appendChild(tile);
    });
  }

  function selectWallpaper(id) {
    if (!state.settings) return;
    state.settings.wallpaperMode = id || 'random';
    saveSettingsNow();
    const chosen = selectedWallpaper();
    if (state.settings.wallpaperMode !== 'random' && !chosen) {
      state.settings.wallpaperMode = 'random';
      saveSettingsNow();
      showToast('Эти обои больше не найдены — включён случайный выбор', 'info');
    }
    applyRandomWallpaper();
    renderWallpaperGrid();
  }

  async function importWallpaperFile(file) {
    if (!file) return;
    try {
      const base64 = await Bridge.readFileAsBase64(file);
      const res = Bridge.saveWallpaper(file.name, base64);
      if (!res || !res.ok) {
        showToast((res && res.message) || 'Не удалось загрузить обои', 'error');
        return;
      }
      if (res.bootstrap) applyBootstrap(res.bootstrap, { keepLocal: true, silentWarnings: true });
      if (res.id) {
        state.settings.wallpaperMode = res.id;
        saveSettingsNow();
      }
      applyRandomWallpaper();
      renderWallpaperGrid();
      showToast(res.message || 'Обои добавлены');
    } catch (e) {
      showError(e, 'Обои');
    }
  }

  async function deleteWallpaper(id) {
    const item = (state.wallpapers || []).find(function (wallpaper) { return wallpaper.id === id; });
    if (!item) return;
    if (!item.custom) {
      showToast('Стандартные обои удалить нельзя', 'info');
      return;
    }
    if (!(await showConfirm('Удалить обои «' + item.name + '»?'))) return;
    const res = Bridge.deleteWallpaper(id);
    if (!res || !res.ok) {
      showToast((res && res.message) || 'Не удалось удалить обои', 'error');
      return;
    }
    if (res.bootstrap) applyBootstrap(res.bootstrap, { keepLocal: true, silentWarnings: true });
    if (state.settings.wallpaperMode === id) {
      state.settings.wallpaperMode = 'random';
      saveSettingsNow();
    }
    applyRandomWallpaper();
    renderWallpaperGrid();
    showToast('Обои удалены');
  }

  // --- sounds --------------------------------------------------------------

  function resolveSound(type) {
    const packs = state.soundPacks || [];
    let pack = packs.find(function (p) { return p.id === state.settings.activeSoundPackId; });
    if (!pack || !pack.sounds[type]) {
      pack = packs.find(function (p) { return p.id === 'Default'; });
    }
    if (!pack) return null;
    const url = pack.sounds[type];
    if (!url) return null;
    const volume = state.settings.volumes[type];
    return { url: url, volume: typeof volume === 'number' ? volume : 1 };
  }

  function getAudio(url) {
    if (!state.audioCache[url]) {
      try {
        const audio = new Audio(url);
        audio.preload = 'auto';
        audio.load();
        state.audioCache[url] = audio;
      } catch (e) {
        return null;
      }
    }
    return state.audioCache[url];
  }

  function warmAudioCache() {
    ['button_click', 'enemy_spawn', 'report_success'].forEach(function (type) {
      const resolved = resolveSound(type);
      if (resolved) getAudio(resolved.url);
    });
  }

  function playSound(type) {
    const resolved = resolveSound(type);
    if (!resolved || !resolved.volume) return;
    const source = getAudio(resolved.url);
    if (!source) return;
    try {
      const node = source.cloneNode(true);
      node.volume = Math.max(0, Math.min(1, resolved.volume));
      const promise = node.play();
      if (promise && typeof promise.catch === 'function') {
        promise.catch(function () { /* autoplay policy */ });
      }
    } catch (e) {
      console.warn('sound failed', type, e);
    }
  }

  // --- theme ---------------------------------------------------------------

  function applyTheme() {
    if (!state.settings) return;
    const colors = Core.normalizeThemeColors(state.settings.themeColors);
    Object.keys(colors).forEach(function (variable) {
      document.documentElement.style.setProperty(variable, colors[variable]);
      const input = document.querySelector('input[data-color="' + variable + '"]');
      if (input) input.value = colors[variable];
    });

    const selector = $('theme-selector');
    if (selector && selector.value !== state.settings.activeThemeId) {
      ensureThemeOption(state.settings.activeThemeId);
      selector.value = state.settings.activeThemeId;
    }
    updateTimerPositionClass();
    applyDisplaySettings();
  }

  function ensureThemeOption(themeId) {
    const selector = $('theme-selector');
    if (!selector || !themeId) return;
    if (selector.querySelector('option[value="' + themeId + '"]')) return;
    let label = themeId;
    if (themeId === '__custom') label = '— Пользовательская (изменённая) —';
    else {
      const saved = state.settings.savedThemes.find(function (t) { return t.id === themeId; });
      if (saved) label = '★ ' + saved.name;
    }
    selector.appendChild(new Option(label, themeId));
  }

  function applySelectedTheme(themeId) {
    if (!state.settings) return;
    if (themeId !== '__custom') {
      state.settings.themeColors = Core.getThemePalette(themeId, state.settings);
      state.settings.activeThemeId = themeId;
    }
    saveSettings();
    applyTheme();
  }

  function updateThemeColor(variable, value) {
    if (!state.settings) return;
    state.settings.themeColors[variable] = value;
    state.settings.activeThemeId = '__custom';
    ensureThemeOption('__custom');
    saveSettings();
    applyTheme();
  }

  function renderThemeSelector() {
    const selector = $('theme-selector');
    if (!selector || !state.settings) return;
    selector.innerHTML = '';
    selector.appendChild(new Option('Стандартная', '__dark'));
    if (state.settings.activeThemeId === '__custom') {
      selector.appendChild(new Option('— Пользовательская (изменённая) —', '__custom'));
    }
    state.settings.savedThemes.forEach(function (theme) {
      selector.appendChild(new Option('★ ' + theme.name, theme.id));
    });
    selector.value = state.settings.activeThemeId;
  }

  async function saveCurrentTheme() {
    const name = await showPrompt('Введите название для темы:', 'Сохранение темы');
    if (!name || !name.trim()) return;
    const theme = { id: Core.createId('theme'), name: name.trim().slice(0, 40), colors: Core.normalizeThemeColors(state.settings.themeColors) };
    state.settings.savedThemes.push(theme);
    state.settings.activeThemeId = theme.id;
    saveSettingsNow();
    renderThemeSelector();
    applyTheme();
    showToast('Тема «' + theme.name + '» сохранена');
  }

  async function deleteSelectedTheme() {
    const selector = $('theme-selector');
    const value = selector ? selector.value : '';
    if (value === '__dark' || value === '__custom') {
      showToast('Встроенные темы нельзя удалить', 'info');
      return;
    }
    const theme = state.settings.savedThemes.find(function (t) { return t.id === value; });
    if (!theme) { showToast('Тема не найдена', 'error'); return; }
    if (!(await showConfirm('Удалить тему «' + theme.name + '»?'))) return;
    state.settings.savedThemes = state.settings.savedThemes.filter(function (t) { return t.id !== value; });
    state.settings.activeThemeId = '__dark';
    state.settings.themeColors = Object.assign({}, Core.DEFAULT_THEME_COLORS);
    saveSettingsNow();
    renderThemeSelector();
    applyTheme();
    showToast('Тема удалена');
  }

  function resetTheme() {
    state.settings.activeThemeId = '__dark';
    state.settings.themeColors = Object.assign({}, Core.DEFAULT_THEME_COLORS);
    saveSettingsNow();
    renderThemeSelector();
    applyTheme();
    showToast('Тема сброшена к стандартной');
  }

  // --- screens -------------------------------------------------------------

  const SCREEN_IDS = ['menu', 'countdown', 'death', 'result', 'settings'];

  function detachModals() {
    $$('.modal-overlay').forEach(function (modal) {
      if (modal.parentElement !== document.body) document.body.appendChild(modal);
    });
  }

  function showScreen(screenId) {
    if (SCREEN_IDS.indexOf(screenId) < 0) return;
    closeAllModals();
    if (screenId === 'menu' || screenId === 'settings') {
      stopGameTimers();
      state.busy = false;
      state.reportSent = false;
      state.reason = '';
      state.blocked = false;
    }
    $$('.screen').forEach(function (screen) { screen.classList.remove('active'); });
    const target = $('screen-' + screenId);
    if (target) target.classList.add('active');
    state.screen = screenId;

    if (screenId === 'menu') {
      renderLobbyProfile();
      applyRandomWallpaper();
      if (!state.taglineTimer) startTaglineRotation();
    } else if (screenId === 'settings') {
      renderSettingsScreen();
      switchTab(state.settingsTab || 'appearance');
    }
  }

  function exitToMenu() {
    stopGameTimers();
    state.busy = false;
    state.reportSent = false;
    state.activeOpponent = null;
    closeAllModals();
    showScreen('menu');
  }

  function closeAllModals() {
    $$('.modal-overlay.active').forEach(function (modal) { modal.classList.remove('active'); });
  }

  function closeModal(id) {
    const modal = $(id);
    if (modal) modal.classList.remove('active');
  }

  function isModalOpen() {
    return Boolean(document.querySelector('.modal-overlay.active'));
  }

  // --- taglines ------------------------------------------------------------

  function getTaglineTexts() {
    return Core.getTaglineTexts(state.db);
  }

  function setRandomTagline() {
    const texts = getTaglineTexts();
    const element = $('menu-tagline');
    if (!element) return;
    element.textContent = texts[Math.floor(Math.random() * texts.length)] || 'тренировка жалоб на скорость';
  }

  function startTaglineRotation() {
    clearInterval(state.taglineTimer);
    state.taglineTimer = setInterval(function () {
      const element = $('menu-tagline');
      if (!element) return;
      element.classList.add('fade-out');
      setTimeout(function () {
        setRandomTagline();
        element.classList.remove('fade-out');
      }, 400);
    }, 30000);
  }

  // --- lobby profile -------------------------------------------------------

  function renderLobbyProfile() {
    if (!state.profile) return;
    const stats = Core.computeProfileStats(state.profile);
    setText('profile-total-attempts', formatNumber(stats.total));
    setText('profile-successful-attempts', formatNumber(stats.completed));
    setText('profile-best-time', stats.best === null ? '-' : Core.formatStopwatchTime(stats.best * 1000));
    setText('profile-average-time', stats.average === null ? '-' : Core.formatStopwatchTime(stats.average * 1000));

    const list = $('menu-attempts-list');
    if (!list) return;
    list.innerHTML = '';
    const recent = state.profile.attempts.slice(-8).reverse();
    if (!recent.length) {
      const empty = el('li', 'muted text-center empty-hint', 'Пока нет сыгранных тренировок.');
      list.appendChild(empty);
      return;
    }
    recent.forEach(function (attempt) {
      const item = el('li', 'attempt-list-item ' + (attempt.success ? 'green-text' : 'red-text'));
      const left = el('span', 'attempt-main');
      left.textContent = (attempt.success ? 'OK' : 'FAIL') + '  ' + Core.formatStopwatchTime(attempt.time * 1000) +
        '  ' + attempt.opponent;
      const right = el('span', 'muted', attempt.mode);
      item.appendChild(left);
      item.appendChild(right);
      item.title = (attempt.reason ? 'Причина: ' + attempt.reason : 'Без причины') + ' · ' + (attempt.date || '');
      list.appendChild(item);
    });
  }

  // --- opponent & death screen --------------------------------------------

  function buildRandomOpponent() {
    return Core.buildOpponent(state.db, {
      customOpponents: state.customOpponents,
      useCustomOpponents: state.settings ? state.settings.useCustomOpponents !== false : true,
      customChance: state.settings ? state.settings.customOpponentChance : 60,
      opponentPriorities: state.settings ? state.settings.opponentPriorities : {},
      standardPools: state.standardPools,
      avatarsByName: state.avatarsByName,
      defaultAvatarUrl: state.defaultAvatarUrl || ''
    });
  }

  function renderOpponent() {
    const opponent = state.activeOpponent;
    const stats = state.fightStats;
    if (!opponent) return;

    setText('death-log-line', Core.formatClock(new Date()) + ' Вы погибли от игрока [' +
      Core.displayName('factions', opponent.faction) + '] ' + opponent.name);
    setText('death-cause', Core.causeName(opponent.cause));
    setText('opponent-faction-text', Core.displayName('factions', opponent.faction));
    setText('opponent-name-text', opponent.name);
    const suitUpgrade = Core.formatUpgrade(opponent.suit.level);
    const suitQuality = opponent.suit.quality || poolQuality('suits', opponent.suit.name);
    setText('gear-suit', Core.displayName('suits', opponent.suit.name) + (suitUpgrade ? ' | ' + suitUpgrade : ''));
    applyQualityClass($('gear-suit'), suitQuality);
    const weaponUpgrade = Core.formatUpgrade(opponent.weapon.level);
    setText('gear-weapon', opponent.weapon.name + (weaponUpgrade ? ' | ' + weaponUpgrade : ''));
    applyQualityClass($('gear-weapon'), opponent.weapon.rarity);
    const containerQuality = opponent.containerQuality || poolQuality('containers', opponent.container);
    setText('gear-container', Core.displayName('containers', opponent.container));
    applyQualityClass($('gear-container'), containerQuality);

    const logo = $('faction-logo-svg');
    if (logo) {
      logo.style.color = String(opponent.faction).toLowerCase() === 'covenant' ? '#e4e0da' : 'var(--color-accent-red)';
    }

    const boosts = $('boosts-grid');
    if (boosts) {
      boosts.innerHTML = '';
      (opponent.buffs || []).forEach(function (buff) {
        const slot = el('div', 'boost-slot');
        slot.title = Core.displayName('buffs', buff);
        slot.appendChild(el('div', 'boost-icon ' + Core.getBuffIconClass(buff)));
        boosts.appendChild(slot);
      });
    }

    const avatar = $('avatar-img-element');
    const avatarVideo = $('avatar-video-element');
    if (avatar) {
      const fallback = state.defaultAvatarUrl || '';
      setAvatarMedia(avatar, avatarVideo, opponent.avatarUrl || fallback, fallback);
    }

    if (stats) {
      const hp = $('hp-bar-fill');
      const shield = $('shield-bar-fill');
      if (hp) hp.style.width = stats.hpPercent + '%';
      if (shield) shield.style.width = stats.shieldPercent + '%';
      setText('stat-damage', stats.damagePercent + '% - ' + stats.damageValue);
      const hits = $('stat-hits');
      if (hits) {
        hits.innerHTML = '';
        const labels = ['<span class="hit-icon">&#x1F464;</span> ' + stats.hits[0],
          '<span class="hit-icon red-text">&#x1F464;</span> ' + stats.hits[1],
          '<span class="hit-icon">&#x1F464;</span> ' + stats.hits[2]];
        labels.forEach(function (html, index) {
          if (index > 0) hits.appendChild(document.createTextNode(' / '));
          const span = el('span');
          span.innerHTML = html;
          hits.appendChild(span);
        });
      }
      setText('stat-distance', stats.distance.toFixed(1) + ' м');
      setText('stat-plate', stats.plate[0] + ' - ' + stats.plate[1]);
      setText('contributed-value', stats.contributed + '%');
      const sector = $('radar-sector');
      if (sector) sector.setAttribute('transform', 'rotate(' + stats.radarAngle + ' 50 50)');
    }
  }

  function buildFightDetails() {
    const body = $('fight-details-body');
    if (!body) return;
    body.innerHTML = '';
    const opponent = state.activeOpponent;
    const stats = state.fightStats;
    if (!opponent || !stats) return;

    const grid = el('div', 'fight-details-grid');
    const rows = [
      ['Противник', '[' + Core.displayName('factions', opponent.faction) + '] ' + opponent.name],
      ['Костюм', Core.displayName('suits', opponent.suit.name) +
        (Core.formatUpgrade(opponent.suit.level) ? ' ' + Core.formatUpgrade(opponent.suit.level) : ''),
        opponent.suit.quality || poolQuality('suits', opponent.suit.name)],
      ['Оружие', opponent.weapon.name +
        (Core.formatUpgrade(opponent.weapon.level) ? ' ' + Core.formatUpgrade(opponent.weapon.level) : ''),
        opponent.weapon.rarity],
      ['Контейнер', Core.displayName('containers', opponent.container),
        opponent.containerQuality || poolQuality('containers', opponent.container)],
      ['Причина смерти', Core.causeName(opponent.cause)],
      ['Урон', stats.damagePercent + '% - ' + stats.damageValue],
      ['Попадания', stats.hits.join(' / ')],
      ['Дистанция', stats.distance.toFixed(1) + ' м'],
      ['Эффективность плит', stats.plate[0] + ' - ' + stats.plate[1]],
      ['Вклад', stats.contributed + '%']
    ];
    rows.forEach(function (row) {
      const wrapper = el('div', 'fight-details-row');
      wrapper.appendChild(el('span', 'muted', row[0]));
      const value = el('span', '', row[1]);
      if (row[2]) value.classList.add(Core.qualityClass(row[2]));
      wrapper.appendChild(value);
      grid.appendChild(wrapper);
    });
    body.appendChild(grid);
    body.appendChild(el('div', 'fight-details-section', 'Баффы'));
    const buffs = el('div', 'fight-details-buffs');
    (opponent.buffs || []).forEach(function (buff) {
      const chip = el('span', 'buff-chip');
      const quality = poolQuality('buffs', buff);
      if (quality) chip.classList.add(Core.qualityClass(quality));
      chip.appendChild(el('span', 'boost-icon ' + Core.getBuffIconClass(buff)));
      chip.appendChild(document.createTextNode(buff));
      buffs.appendChild(chip);
    });
    body.appendChild(buffs);
    if (stats) {
      body.appendChild(el('div', 'fight-details-section', 'Текущий забег'));
      const current = el('div', 'fight-details-row');
      current.appendChild(el('span', 'muted', 'Время с момента смерти'));
      current.appendChild(el('span', '', Core.formatStopwatchTime(currentElapsed())));
      body.appendChild(current);
    }
  }

  // --- timers & training ---------------------------------------------------

  function stopGameTimers() {
    Object.keys(timers).forEach(function (key) {
      if (timers[key]) {
        clearInterval(timers[key]);
        timers[key] = null;
      }
    });
    state.autoStarted = false;
    state.respawnLeft = 0;
    state.giveUpLeft = 0;
    const hint = $('respawn-auto-hint');
    if (hint) hint.style.display = 'none';
  }

  function currentElapsed() {
    if (!state.startTime) return 0;
    return Math.max(0, now() - state.startTime);
  }

  function updateHud() {
    state.elapsed = currentElapsed();
    setText('hud-timer', Core.formatStopwatchTime(state.elapsed));
  }

  function updateTimerPositionClass() {
    const timer = $('hud-timer');
    if (!timer || !state.settings) return;
    timer.className = 'hud-timer red-text ' + state.settings.timerPosition;
  }

  function resolveMode(modeId) {
    if (modeId === 'basic') {
      const base = {
        id: 'basic',
        basic: true,
        name: 'Базовая тренировка',
        countdown: state.settings.countdown,
        requireBlock: false,
        reasons: []
      };
      base.reasons = Core.getModeReasons(state.db, base).map(function (r) { return r.name; });
      return base;
    }
    const custom = state.settings.customModes.find(function (mode) { return mode.id === modeId; });
    if (!custom) return null;
    return Object.assign({}, custom, { basic: false });
  }

  function startTraining(modeId) {
    if (state.busy) return;
    stopGameTimers();
    closeAllModals();
    const mode = resolveMode(modeId);
    if (!mode) {
      showToast('Режим не найден', 'error');
      return;
    }
    state.busy = true;
    state.activeMode = mode;
    state.reportSent = false;
    state.reason = '';
    state.blocked = false;
    state.elapsed = 0;
    state.startTime = 0;
    state.autoStarted = false;
    state.lastResult = null;
    state.giveUpLeft = 0;

    resetReportForm();

    state.fightStats = Core.generateFightStats();
    state.activeOpponent = buildRandomOpponent();
    if (!state.activeOpponent) {
      showToast('Нет данных для противника: заполните пулы в «Настройки → Обмундирование» или создайте кастомного противника.', 'error', 6000);
      showScreen('menu');
      return;
    }
    renderOpponent();

    showScreen('countdown');
    state.busy = true;
    const count = Math.max(0, mode.countdown);
    renderCountdown(count);

    if (count <= 0) {
      launchDeathScreen();
      state.busy = false;
      return;
    }

    let remaining = count;
    timers.countdown = setInterval(function () {
      remaining -= 1;
      if (remaining <= 0) {
        clearInterval(timers.countdown);
        timers.countdown = null;
        state.busy = false;
        launchDeathScreen();
      } else {
        renderCountdown(remaining);
      }
    }, 1000);
  }

  function renderCountdown(value) {
    const number = $('countdown-number');
    if (!number) return;
    number.textContent = String(value);
    number.classList.remove('pop');
    void number.offsetWidth;
    number.classList.add('pop');
  }

  function launchDeathScreen() {
    if (!state.activeOpponent) return;
    showScreen('death');
    playSound('enemy_spawn');

    state.startTime = now();
    state.elapsed = 0;
    updateHud();
    clearInterval(timers.stopwatch);
    timers.stopwatch = setInterval(updateHud, 50);

    state.respawnLeft = state.settings.respawnDelay;
    state.giveUpLeft = 30;
    state.autoStarted = false;
    const hint = $('respawn-auto-hint');
    if (hint) hint.style.display = 'none';

    clearInterval(timers.respawn);
    timers.respawn = null;
    renderRespawnButton();
    startAutoRespawn();
    timers.respawn = setInterval(function () {
      if (state.respawnLeft > 0) state.respawnLeft = Math.max(0, state.respawnLeft - 1);
      if (state.giveUpLeft > 0) state.giveUpLeft = Math.max(0, state.giveUpLeft - 1);
      renderRespawnButton();
      if (state.respawnLeft <= 0 && state.giveUpLeft <= 0) {
        clearInterval(timers.respawn);
        timers.respawn = null;
      }
    }, 1000);
    updateReportButton();
  }

  function renderRespawnButton() {
    const button = $('btn-respawn');
    if (!button) return;
    const canRespawn = state.reportSent && state.respawnLeft <= 0;
    const canGiveUp = !state.reportSent && state.giveUpLeft <= 0;
    const enabled = canRespawn || canGiveUp;
    button.disabled = !enabled;
    button.classList.toggle('disabled', !enabled);
    button.classList.toggle('giveup', canGiveUp);
    let label;
    if (canRespawn) {
      label = 'ВОЗРОДИТЬСЯ';
    } else if (canGiveUp) {
      label = 'ВОЗРОДИТЬСЯ БЕЗ ЖАЛОБЫ';
    } else if (state.respawnLeft > 0) {
      label = 'Ждите ' + state.respawnLeft + ' ' +
        Core.pluralRu(state.respawnLeft, 'секунду', 'секунды', 'секунд');
    } else if (state.giveUpLeft > 0) {
      label = 'Сначала жалоба · отказ через ' + state.giveUpLeft + ' с';
    } else {
      label = 'Сначала отправьте жалобу';
    }
    setText('respawn-btn-text', label);
  }

  function startAutoRespawn() {
    if (state.autoStarted) return;
    state.autoStarted = true;
    state.autoLeft = 297;
    const hint = $('respawn-auto-hint');
    if (hint) hint.style.display = 'block';
    const renderHint = function () {
      const mins = Math.floor(state.autoLeft / 60);
      const secs = state.autoLeft % 60;
      setText('respawn-auto-hint', 'Через ' + mins + ' мин ' + secs + ' с Вы автоматически возродитесь на выбранной точке');
    };
    renderHint();
    clearInterval(timers.auto);
    timers.auto = setInterval(function () {
      state.autoLeft -= 1;
      if (state.autoLeft <= 0) {
        clearInterval(timers.auto);
        timers.auto = null;
        finishAttempt(true);
      } else {
        renderHint();
      }
    }, 1000);
  }

  function updateReportButton() {
    const button = $('btn-report');
    if (!button) return;
    button.classList.toggle('report-done', state.reportSent);
    button.classList.toggle('report-required', Boolean(state.activeMode && state.activeMode.requireBlock && !state.reportSent));
  }

  function resetReportForm() {
    const select = $('report-reason-select');
    if (select) {
      select.innerHTML = '';
      select.appendChild(new Option('Выберите причину...', '', true, true));
      select.options[0].disabled = true;
      select.options[0].hidden = true;
    }
    const description = $('report-description');
    if (description) description.value = '';
    const block = $('block-player-checkbox');
    if (block) block.checked = false;
    setText('char-counter', '250');
    setText('report-required-hint', state.activeMode && state.activeMode.requireBlock
      ? 'Для этого режима нужно отметить блокировку игрока.'
      : '');
    const hint = $('report-required-hint');
    if (hint) hint.classList.toggle('visible', Boolean(state.activeMode && state.activeMode.requireBlock));
    updateReportValidation();
  }

  function populateReportReasons() {
    const select = $('report-reason-select');
    if (!select) return;
    select.innerHTML = '';
    const placeholder = new Option('Выберите причину...', '', true, true);
    placeholder.disabled = true;
    placeholder.hidden = true;
    select.appendChild(placeholder);
    const reasons = Core.getModeReasons(state.db, state.activeMode || { basic: true });
    reasons.forEach(function (reason) {
      select.appendChild(new Option(reason.name, reason.name));
    });
    if (!reasons.length) {
      const empty = new Option('Нет доступных причин', '', true, true);
      empty.disabled = true;
      select.appendChild(empty);
    }
  }

  function openReportModal() {
    if (!state.activeOpponent || !state.activeMode) return;
    if (state.reportSent) {
      showToast('Жалоба уже отправлена', 'info');
      return;
    }
    setText('report-modal-player-name', state.activeOpponent.name);
    setText('report-block-player-name', state.activeOpponent.name);
    resetReportForm();
    populateReportReasons();
    const modal = $('modal-report');
    if (modal) modal.classList.add('active');
    updateReportValidation();
    const select = $('report-reason-select');
    if (select && select.focus) select.focus();
  }

  function updateReportValidation() {
    const select = $('report-reason-select');
    const block = $('block-player-checkbox');
    const reason = select ? select.value : '';
    const blocked = block ? block.checked : false;
    const result = Core.validateReport(reason, blocked, state.activeMode || {});
    const submit = $('btn-submit-report');
    if (submit) {
      submit.disabled = !result.valid;
      submit.classList.toggle('disabled', !result.valid);
    }
    const hint = $('report-required-hint');
    if (hint) hint.classList.toggle('visible', result.missingBlock);
    return result;
  }

  function submitReport() {
    if (!state.activeMode) return;
    if (state.reportSent) return;
    const select = $('report-reason-select');
    const block = $('block-player-checkbox');
    const reason = select ? select.value : '';
    const blocked = block ? block.checked : false;
    const validation = Core.validateReport(reason, blocked, state.activeMode);
    if (!validation.valid) {
      if (validation.missingReason) showToast('Выберите причину жалобы', 'error');
      else if (validation.missingBlock) showToast('Отметьте блокировку игрока — это условие режима', 'error');
      return;
    }
    state.reason = reason;
    state.blocked = blocked;
    state.reportSent = true;
    closeModal('modal-report');
    const sent = $('modal-sent');
    if (sent) sent.classList.add('active');

    clearInterval(timers.respawn);
    timers.respawn = null;
    state.respawnLeft = 0;
    renderRespawnButton();
    updateReportButton();
  }

  function closeSentModal() {
    closeModal('modal-sent');
    renderRespawnButton();
  }

  function finishAttempt(force) {
    if (!state.activeMode) return;
    if (state.reportSent && state.respawnLeft > 0) return;
    if (!state.reportSent && !force && state.giveUpLeft > 0) return;
    const elapsed = currentElapsed();
    clearInterval(timers.stopwatch);
    timers.stopwatch = null;
    clearInterval(timers.auto);
    timers.auto = null;
    clearInterval(timers.respawn);
    timers.respawn = null;
    state.busy = false;

    const success = state.reportSent && Core.isAttemptSuccess(state.reason, state.blocked, state.activeMode);
    const previousBest = state.profile.best;
    const attempt = {
      time: Math.round(elapsed) / 1000,
      success: success,
      mode: state.activeMode.name,
      opponent: state.activeOpponent ? state.activeOpponent.name : '—',
      reason: state.reason,
      date: new Date().toISOString()
    };
    Core.recordAttempt(state.profile, attempt);
    saveProfile();
    state.lastResult = { attempt: attempt, previousBest: previousBest };

    renderResult(elapsed, success, previousBest);
    if (success) playSound('report_success');
    showScreen('result');
    renderLobbyProfile();
  }

  function renderResult(elapsed, success, previousBest) {
    const time = $('result-time');
    if (time) {
      time.textContent = Core.formatStopwatchTime(elapsed);
      time.className = 'result-time ' + (success ? 'green-text' : 'red-text');
    }
    setText('result-status', success ? 'Задание выполнено' : 'Задание не выполнено');
    setText('result-reason', 'Причина: ' + (state.reason || '—'));
    setText('result-opponent', 'Противник: ' + (state.activeOpponent ? state.activeOpponent.name : '—') +
      ' · ' + (state.activeMode ? state.activeMode.name : ''));

    const bestLine = $('result-best');
    if (bestLine) {
      bestLine.className = 'result-details-text';
      if (!success) {
        bestLine.classList.add('red-text');
        bestLine.textContent = !state.reportSent
          ? 'Жалоба не отправлена — задание провалено'
          : 'Жалоба не прошла проверку: ' +
            (state.activeMode && state.activeMode.requireBlock && !state.blocked
              ? 'нужно было заблокировать игрока'
              : 'не выбрана причина');
      } else if (previousBest === null) {
        bestLine.classList.add('green-text');
        bestLine.textContent = 'Первый успешный результат — рекорд установлен!';
      } else if (elapsed / 1000 < previousBest) {
        const delta = previousBest - elapsed / 1000;
        bestLine.classList.add('green-text');
        bestLine.textContent = 'Новый рекорд! Быстрее на ' + delta.toFixed(3) + ' с';
      } else {
        const delta = elapsed / 1000 - previousBest;
        bestLine.classList.add('muted');
        bestLine.textContent = 'До рекорда: +' + delta.toFixed(3) + ' с';
      }
    }
  }

  // --- settings screen -----------------------------------------------------

  function populateStaticLists() {
    buildReasonChecklist($('create-run-reasons'));
    renderCustomOpponentOptions();
  }

  function fillPoolSelect(id, values, labelFn) {
    const select = $(id);
    if (!select) return;
    const current = select.value;
    select.innerHTML = '';
    values.forEach(function (value) {
      const option = document.createElement('option');
      option.value = value;
      option.textContent = labelFn ? labelFn(value) : value;
      select.appendChild(option);
    });
    if (!select.options.length) {
      const empty = document.createElement('option');
      empty.value = '';
      empty.textContent = 'Пусто — добавьте в «Обмундирование»';
      select.appendChild(empty);
    }
    if (current && Array.prototype.some.call(select.options, function (option) { return option.value === current; })) {
      select.value = current;
    }
  }

  function renderCustomOpponentOptions() {
    const pools = currentStandardPools();
    fillPoolSelect('new-opp-faction', pools.factions, function (value) {
      return Core.displayName('factions', value);
    });
  }

  function buildReasonChecklist(container) {
    if (!container) return;
    container.innerHTML = '';
    (state.db.reasons || []).forEach(function (reason) {
      if (!reason.name) return;
      container.appendChild(buildCheckbox(reason.name, reason.name));
    });
    if (!state.db.reasons.length) {
      container.appendChild(el('span', 'muted font-sm', 'В UserData/Content/data/report_reasons.toml нет причин'));
    }
  }

  function buildCheckbox(value, label) {
    const wrapper = el('label', 'checkbox-container');
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.value = value;
    const box = el('span', 'custom-checkbox');
    wrapper.appendChild(input);
    wrapper.appendChild(box);
    wrapper.appendChild(document.createTextNode(' ' + label));
    return wrapper;
  }

  function renderSettingsScreen() {
    if (!state.settings) return;
    setText('settings-countdown-value', state.settings.countdown + ' сек.');
    setText('settings-respawn-value', state.settings.respawnDelay + ' сек.');
    renderTimerPositionSelect();
    renderThemeSelector();
    renderSoundpackSelector();
    renderModesLists();
    renderCustomOpponentsList();
    renderSettingsVolumes();
    renderWallpaperGrid();
    renderStandardSettings();
    const madeWith = $('made-with-nina');
    if (madeWith) madeWith.classList.toggle('visible', state.settingsTab === 'data');
    toggleTimerPreview(false);

    const hint = $('report-required-hint');
    if (hint && state.activeMode && state.activeMode.requireBlock) {
      hint.textContent = 'Для этого режима нужно отметить блокировку игрока.';
    }
  }

  function catalogNames(list) {
    return (Array.isArray(list) ? list : []).map(function (item) {
      return String((item && item.name) || '').trim();
    }).filter(Boolean);
  }

  function weaponLabel(weapon) {
    const item = weapon || {};
    const parts = [String(item.name || '')];
    const upgrade = Core.formatUpgrade(item.level);
    if (upgrade) parts.push(upgrade);
    return parts.join(' · ');
  }

  const STANDARD_POOL_TABS = ['names', 'factions', 'weapons', 'suits', 'containers', 'buffs', 'avatars'];

  function currentStandardPools() {
    if (!state.standardPools) state.standardPools = Core.normalizeStandardPools(null);
    return state.standardPools;
  }

  function setStandardSubtab(tab) {
    if (STANDARD_POOL_TABS.indexOf(tab) < 0) tab = 'names';
    state.standardPoolTab = tab;
    $$('#tab-standard .standard-subtab').forEach(function (button) {
      button.classList.toggle('active', button.dataset.standardTab === tab);
    });
    $$('#tab-standard .standard-pool-panel').forEach(function (panel) {
      panel.classList.toggle('active', panel.dataset.standardPanel === tab);
    });
  }

  function poolQuality(type, name) {
    const items = currentStandardPools()[type] || [];
    const item = items.find(function (entry) {
      const entryName = entry && typeof entry === 'object' ? entry.name : entry;
      return entryName === name;
    });
    if (!item) return '';
    return type === 'weapons' ? item.rarity : item.quality;
  }

  function applyQualityClass(element, quality) {
    if (!element) return;
    ['quality-otmychka', 'quality-novichok', 'quality-stalker', 'quality-veteran', 'quality-master', 'quality-legend']
      .forEach(function (name) { element.classList.remove(name); });
    if (quality) element.classList.add(Core.qualityClass(quality));
  }

  function renderPoolList(type) {
    const list = $('pool-' + type + '-list');
    if (!list) return;
    list.innerHTML = '';
    const pools = currentStandardPools();
    const items = pools[type] || [];
    if (!items.length) {
      list.appendChild(el('li', 'muted text-center empty-hint', 'Пул пуст — добавьте значения.'));
      return;
    }
    items.forEach(function (item) {
      const row = el('li', 'pool-list-item');
      const isObject = item && typeof item === 'object';
      const value = isObject ? item.name : String(item);
      let label = value;
      let meta = '';
      let quality = '';
      if (type === 'weapons') {
        quality = item.rarity;
        meta = Core.formatUpgrade(item.level) || 'без заточки';
      } else if (type === 'suits') {
        quality = item.quality;
        meta = Core.formatUpgrade(item.level) || 'без заточки';
      } else if (type === 'containers') {
        quality = item.quality;
        label = Core.displayName('containers', value);
      } else if (type === 'buffs') {
        quality = item.quality;
        label = Core.displayName('buffs', value);
      } else if (type === 'factions') {
        label = Core.displayName('factions', value);
      }
      const nameEl = el('span', 'pool-list-name', label);
      if (quality) {
        nameEl.classList.add(Core.qualityClass(quality));
      }
      row.appendChild(nameEl);
      if (meta) row.appendChild(el('span', 'pool-list-meta', meta));
      const remove = el('button', 'pool-remove', '×');
      remove.type = 'button';
      remove.title = 'Убрать из пула';
      remove.dataset.action = 'pool-remove';
      remove.dataset.pool = type;
      remove.dataset.value = value;
      row.appendChild(remove);
      list.appendChild(row);
    });
  }

  function renderPoolLists() {
    STANDARD_POOL_TABS.forEach(renderPoolList);
  }

  function renderCustomOpponentChance() {
    if (!state.settings) return;
    const useCustom = $('setting-use-custom-opponents');
    if (useCustom) useCustom.checked = state.settings.useCustomOpponents !== false;
    const customChance = $('standard-custom-chance');
    if (customChance) {
      customChance.value = state.settings.customOpponentChance;
      customChance.disabled = state.settings.useCustomOpponents === false;
    }
  }

  function renderStandardSettings() {
    if (!state.settings) return;
    const avatarSelect = $('pool-avatar-select');
    if (avatarSelect) {
      const current = avatarSelect.value;
      avatarSelect.innerHTML = '';
      Object.keys(state.avatarsByName || {}).filter(function (name) {
        return /^[^/\\]+$/.test(name) && name === name.toLowerCase();
      }).sort().forEach(function (name) {
        const option = document.createElement('option');
        option.value = name;
        option.textContent = name;
        avatarSelect.appendChild(option);
      });
      if (current) avatarSelect.value = current;
    }
    renderPoolLists();
    ['pool-weapon-rarity', 'pool-suit-quality', 'pool-container-quality', 'pool-buff-quality'].forEach(function (id) {
      const select = $(id);
      if (select) {
        applyQualityClass(select, select.value);
        styleSelectOptions(select);
      }
    });
    setStandardSubtab(state.standardPoolTab || 'names');
  }

  function saveStandardPools() {
    state.standardPools = Core.normalizeStandardPools(state.standardPools);
    const toml = Core.buildStandardPoolsToml(state.standardPools);
    const res = Bridge.saveStandardPools(toml);
    if (!res || !res.ok) {
      showToast((res && res.message) || 'Не удалось сохранить пулы', 'error');
      return false;
    }
    renderStandardSettings();
    renderCustomOpponentOptions();
    return true;
  }

  function poolValueExists(type, value) {
    const pools = currentStandardPools();
    return (pools[type] || []).some(function (item) {
      const itemValue = item && typeof item === 'object' ? item.name : item;
      return String(itemValue).toLowerCase() === value.toLowerCase();
    });
  }

  function addPoolItem(type) {
    const pools = currentStandardPools();
    let value = '';
    let item = null;
    if (type === 'names') {
      value = String(($('pool-name-input') && $('pool-name-input').value) || '').trim();
      if (value) item = value;
    } else if (type === 'factions') {
      value = String(($('pool-faction-input') && $('pool-faction-input').value) || '').trim();
      if (value) item = value;
    } else if (type === 'containers') {
      const name = String(($('pool-container-input') && $('pool-container-input').value) || '').trim();
      if (name) {
        value = name;
        item = { name: name, quality: ($('pool-container-quality') && $('pool-container-quality').value) || 'Отмычка' };
      }
    } else if (type === 'weapons') {
      const name = String(($('pool-weapon-name') && $('pool-weapon-name').value) || '').trim();
      if (!name) { showToast('Введите название оружия', 'error'); return; }
      value = name;
      item = Core.normalizeWeaponVariant({
        name: name,
        rarity: ($('pool-weapon-rarity') && $('pool-weapon-rarity').value) || 'Отмычка',
        level: ($('pool-weapon-level') && $('pool-weapon-level').value) || 0
      });
    } else if (type === 'suits') {
      const name = String(($('pool-suit-name') && $('pool-suit-name').value) || '').trim();
      if (!name) { showToast('Введите название костюма', 'error'); return; }
      value = name;
      item = {
        name: name,
        level: Core.clamp(parseInt(($('pool-suit-level') && $('pool-suit-level').value) || '0', 10) || 0, 0, 15),
        quality: ($('pool-suit-quality') && $('pool-suit-quality').value) || 'Отмычка'
      };
    } else if (type === 'buffs') {
      const name = String(($('pool-buff-input') && $('pool-buff-input').value) || '').trim();
      if (name) {
        value = name;
        item = { name: name, quality: ($('pool-buff-quality') && $('pool-buff-quality').value) || 'Отмычка' };
      }
    } else if (type === 'avatars') {
      value = String(($('pool-avatar-select') && $('pool-avatar-select').value) || '');
      if (value) item = value;
    }
    if (!value) { showToast('Заполните поле', 'error'); return; }
    if (poolValueExists(type, value)) { showToast('Такое значение уже есть в пуле', 'error'); return; }
    pools[type].push(item);
    if (!saveStandardPools()) return;
    if (type === 'names' && $('pool-name-input')) $('pool-name-input').value = '';
    if (type === 'factions' && $('pool-faction-input')) $('pool-faction-input').value = '';
    if (type === 'containers' && $('pool-container-input')) $('pool-container-input').value = '';
    if (type === 'weapons' && $('pool-weapon-name')) $('pool-weapon-name').value = '';
    if (type === 'suits' && $('pool-suit-name')) $('pool-suit-name').value = '';
    if (type === 'buffs' && $('pool-buff-input')) $('pool-buff-input').value = '';
    showToast('Добавлено в пул');
  }

  async function removePoolItem(type, value) {
    if (!(await showConfirm('Удалить «' + value + '» из пула?'))) return;
    const pools = currentStandardPools();
    pools[type] = (pools[type] || []).filter(function (item) {
      const itemValue = item && typeof item === 'object' ? item.name : item;
      return String(itemValue) !== value;
    });
    saveStandardPools();
  }

  function renderSettingsVolumes() {
    if (!state.settings) return;
    const map = {
      'vol-btn': 'button_click',
      'vol-spawn': 'enemy_spawn',
      'vol-report': 'report_success'
    };
    Object.keys(map).forEach(function (id) {
      const input = $(id);
      if (input) input.value = String(state.settings.volumes[map[id]]);
      const value = $(id + '-value');
      if (value) value.textContent = Math.round(state.settings.volumes[map[id]] * 100) + '%';
    });
  }

  function updateVolumeLabel(type, value) {
    const map = { button_click: 'vol-btn', enemy_spawn: 'vol-spawn', report_success: 'vol-report' };
    const label = $(map[type] + '-value');
    if (label) label.textContent = Math.round(value * 100) + '%';
  }

  function switchTab(tab) {
    state.settingsTab = tab;
    $$('.settings-tab').forEach(function (button) {
      button.classList.toggle('active', button.dataset.tab === tab);
    });
    $$('.settings-tab-panel').forEach(function (panel) {
      panel.classList.toggle('active', panel.id === 'tab-' + tab);
    });
    if (tab === 'modes') renderModesLists();
    if (tab === 'opponents') renderCustomOpponentsList();
    if (tab === 'appearance') { renderThemeSelector(); applyTheme(); renderWallpaperGrid(); }
    if (tab === 'sound') { renderSoundpackSelector(); renderSettingsVolumes(); }
    if (tab === 'standard') renderStandardSettings();
    const madeWith = $('made-with-nina');
    if (madeWith) madeWith.classList.toggle('visible', tab === 'data');
    toggleTimerPreview(false);
  }

  function adjustCountdown(delta) {
    state.settings.countdown = Core.clamp(state.settings.countdown + delta, 1, 10);
    saveSettings();
    setText('settings-countdown-value', state.settings.countdown + ' сек.');
  }

  function adjustRespawn(delta) {
    state.settings.respawnDelay = Core.clamp(state.settings.respawnDelay + delta, 0, 60);
    saveSettings();
    setText('settings-respawn-value', state.settings.respawnDelay + ' сек.');
  }

  function renderTimerPositionSelect() {
    const select = $('timer-position-select');
    if (!select || !state.settings) return;
    select.innerHTML = '';
    Core.TIMER_POSITIONS.forEach(function (position) {
      const option = document.createElement('option');
      option.value = position;
      option.textContent = Core.TIMER_POSITION_NAMES[position] || position;
      select.appendChild(option);
    });
    select.value = state.settings.timerPosition;
  }

  function applyTimerPreviewPosition(visible) {
    const preview = $('settings-timer-preview');
    if (!preview || !state.settings) return;
    preview.className = 'hud-timer timer-preview red-text ' + state.settings.timerPosition +
      (visible ? ' visible' : '');
  }

  function toggleTimerPreview(visible) {
    applyTimerPreviewPosition(Boolean(visible && state.trainingSettingsOpen));
  }

  function openTrainingSettings() {
    if (!state.settings) return;
    state.trainingSettingsOpen = true;
    renderTimerPositionSelect();
    setText('settings-countdown-value', state.settings.countdown + ' сек.');
    setText('settings-respawn-value', state.settings.respawnDelay + ' сек.');
    const modal = $('modal-training-settings');
    if (modal) modal.classList.add('active');
    applyTimerPreviewPosition(true);
  }

  function closeTrainingSettings() {
    state.trainingSettingsOpen = false;
    closeModal('modal-training-settings');
    applyTimerPreviewPosition(false);
  }

  function setTimerPosition(position) {
    if (Core.TIMER_POSITIONS.indexOf(position) < 0) return;
    state.settings.timerPosition = position;
    saveSettings();
    renderTimerPositionSelect();
    updateTimerPositionClass();
    applyTimerPreviewPosition(Boolean(state.trainingSettingsOpen));
  }

  async function resetProfileStats() {
    if (!(await showConfirm('Вы уверены, что хотите сбросить всю статистику и результаты?'))) return;
    state.profile = { attempts: [], best: null, completed: 0 };
    saveProfile();
    renderLobbyProfile();
    showToast('Статистика сброшена');
    showScreen('menu');
  }

  // --- custom modes --------------------------------------------------------

  function renderModesLists() {
    renderModesList($('settings-custom-runs-list'), 'Пока нет кастомных спидранов.');
  }

  function renderModesList(container, emptyText) {
    if (!container) return;
    container.innerHTML = '';
    const modes = (state.settings && state.settings.customModes) || [];
    if (!modes.length) {
      container.appendChild(el('li', 'muted text-center empty-hint', emptyText));
      return;
    }
    modes.forEach(function (mode) {
      const item = el('li', 'custom-mode-item');
      const info = el('div', 'mode-info');
      info.appendChild(el('strong', '', mode.name));
      const details = [];
      details.push(mode.countdown + ' с');
      details.push(mode.requireBlock ? 'нужна блокировка' : 'жалоба');
      details.push(mode.reasons.length + ' прич.');
      info.appendChild(el('div', 'mode-meta', details.join(' · ')));
      item.appendChild(info);

      const play = el('button', 'btn-menu w-auto font-sm', 'Играть');
      play.dataset.action = 'run-mode';
      play.dataset.id = mode.id;
      item.appendChild(play);

      const remove = el('button', 'btn-delete-mode', 'Удалить');
      remove.dataset.action = 'delete-mode';
      remove.dataset.id = mode.id;
      item.appendChild(remove);

      container.appendChild(item);
    });
  }

  function addCustomRunReason() {
    const input = $('create-run-custom-reason');
    if (!input) return;
    const value = String(input.value || '').trim();
    if (!value) return;
    const checklist = $('create-run-reasons');
    const existing = checklist
      ? $$('input[type="checkbox"]', checklist).map(function (box) { return box.value.toLowerCase(); })
      : [];
    if (existing.indexOf(value.toLowerCase()) >= 0) {
      showToast('Такая причина уже есть', 'error');
      return;
    }
    const wrapper = buildCheckbox(value, value);
    const box = wrapper.querySelector('input');
    if (box) box.checked = true;
    if (checklist) {
      checklist.appendChild(wrapper);
      if (wrapper.scrollIntoView) wrapper.scrollIntoView({ block: 'nearest' });
    }
    input.value = '';
    input.focus();
  }

  function readRunForm() {
    const nameEl = $(CREATE_RUN_IDS.name);
    const countdownEl = $(CREATE_RUN_IDS.countdown);
    const blockEl = $(CREATE_RUN_IDS.block);
    const checklist = $(CREATE_RUN_IDS.reasons);
    const reasons = checklist
      ? $$('input[type="checkbox"]:checked', checklist).map(function (input) { return input.value; })
      : [];
    return {
      name: nameEl ? nameEl.value.trim() : '',
      countdown: countdownEl ? parseInt(countdownEl.value, 10) : 3,
      requireBlock: Boolean(blockEl && blockEl.checked),
      reasons: reasons
    };
  }

  function resetRunForm() {
    const nameEl = $(CREATE_RUN_IDS.name);
    if (nameEl) nameEl.value = '';
    const countdownEl = $(CREATE_RUN_IDS.countdown);
    if (countdownEl) countdownEl.value = '3';
    const blockEl = $(CREATE_RUN_IDS.block);
    if (blockEl) blockEl.checked = false;
    const checklist = $(CREATE_RUN_IDS.reasons);
    if (checklist) $$('input[type="checkbox"]', checklist).forEach(function (input) { input.checked = false; });
    const customInput = $('create-run-custom-reason');
    if (customInput) customInput.value = '';
  }

  function openCreateRun() {
    resetRunForm();
    const modal = $('modal-create-run');
    if (modal) modal.classList.add('active');
    const nameInput = $(CREATE_RUN_IDS.name);
    if (nameInput && nameInput.focus) nameInput.focus();
  }

  function createCustomRun() {
    const form = readRunForm();
    if (!form.name) { showToast('Введите название спидрана', 'error'); return; }
    if (!form.reasons.length) { showToast('Выберите хотя бы одну причину жалобы', 'error'); return; }
    const mode = Core.createMode(form, state.settings.customModes);
    state.settings.customModes.push(mode);
    saveSettingsNow();
    resetRunForm();
    closeModal('modal-create-run');
    renderModesLists();
    showToast('Спидран «' + mode.name + '» создан');
  }

  async function deleteCustomRun(id) {
    const mode = state.settings.customModes.find(function (m) { return m.id === id; });
    if (!mode) return;
    if (!(await showConfirm('Удалить спидран «' + mode.name + '»?'))) return;
    state.settings.customModes = state.settings.customModes.filter(function (m) { return m.id !== id; });
    saveSettingsNow();
    renderModesLists();
    showToast('Спидран удалён');
  }

  // --- custom opponents ----------------------------------------------------

  function setPendingAvatar(file) {
    state.pendingAvatar = file ? { file: file, name: file.name } : null;
    const label = $('new-opp-avatar-name');
    if (label) label.textContent = file ? file.name : 'Файл не выбран';
  }

  function availableWeapons() {
    return ((state.standardPools && state.standardPools.weapons) || []).slice();
  }

  function availableSuits() {
    return ((state.standardPools && state.standardPools.suits) || []).slice();
  }

  function availableContainers() {
    return ((state.standardPools && state.standardPools.containers) || []).slice();
  }

  function availableBuffs() {
    return ((state.standardPools && state.standardPools.buffs) || []).slice();
  }

  function loadoutDefault() {
    const suits = availableSuits();
    const weapons = availableWeapons();
    const containers = availableContainers();
    const buffs = availableBuffs();
    return {
      suit: suits[0] ? { name: suits[0].name, level: 0, quality: suits[0].quality } : { name: '', level: 0 },
      weapon: weapons[0] || { name: '', level: 0, rarity: 'Отмычка', quality: 50 },
      container: containers[0] ? containers[0].name : '',
      buffs: buffs.slice(0, 4).map(function (item) { return item.name; }),
      buffQualities: buffs.slice(0, 4).map(function (item) { return item.quality; }),
      chance: 50
    };
  }

  function fillLoadoutSelect(select, items, selected, labelFn, metaFn) {
    select.innerHTML = '';
    items.forEach(function (item) {
      const option = document.createElement('option');
      option.value = typeof item === 'string' ? item : item.name;
      option.textContent = labelFn ? labelFn(item) : option.value;
      if (metaFn) metaFn(option, item);
      select.appendChild(option);
    });
    if (selected && !Array.prototype.some.call(select.options, function (option) { return option.value === selected; })) {
      const option = document.createElement('option');
      option.value = selected;
      option.textContent = selected;
      select.appendChild(option);
    }
    if (!select.options.length) {
      const empty = document.createElement('option');
      empty.value = '';
      empty.textContent = 'Пусто — добавьте в «Обмундирование»';
      select.appendChild(empty);
    }
    select.value = selected || (select.options[0] && select.options[0].value) || '';
    applySelectQuality(select);
  }

  function applySelectQuality(select) {
    if (!select) return;
    ['quality-otmychka', 'quality-novichok', 'quality-stalker', 'quality-veteran', 'quality-master', 'quality-legend']
      .forEach(function (name) { select.classList.remove(name); });
    const option = select.selectedOptions && select.selectedOptions[0];
    const quality = option && option.dataset ? option.dataset.quality : '';
    if (quality) select.classList.add(Core.qualityClass(quality));
    styleSelectOptions(select);
  }

  function styleSelectOptions(select) {
    if (!select) return;
    Array.prototype.forEach.call(select.options, function (option) {
      const quality = option.dataset && option.dataset.quality ? option.dataset.quality : option.value;
      if (quality && ['Отмычка', 'Новичок', 'Сталкер', 'Ветеран', 'Мастер', 'Легенда'].indexOf(quality) >= 0) {
        option.style.color = getQualityColor(quality);
      } else {
        option.style.color = '';
      }
      option.style.backgroundColor = '#0d0a0a';
    });
  }

  function getQualityColor(quality) {
    return {
      'Отмычка': '#ececec',
      'Новичок': '#66d66d',
      'Сталкер': '#4aa3ff',
      'Ветеран': '#ef83cc',
      'Мастер': '#ff5e5e',
      'Легенда': '#ffd84d'
    }[Core.normalizeQuality(quality)] || '#ececec';
  }

  function renderLoadoutRow(loadout, index) {
    const item = loadout || {};
    const row = el('div', 'loadout-row');
    row.dataset.index = String(index);
    const head = el('div', 'loadout-head');
    head.appendChild(el('span', 'loadout-title', 'Сборка ' + (index + 1)));
    const custom = el('button', 'loadout-custom-item', 'Своя сборка');
    custom.type = 'button';
    custom.title = 'Настроить сборку вручную: свои названия, качество, заточка и баффы';
    custom.dataset.action = 'open-custom-item';
    head.appendChild(custom);
    const chanceWrap = el('label', 'loadout-chance-wrap');
    chanceWrap.appendChild(document.createTextNode('Шанс '));
    const chance = document.createElement('input');
    chance.type = 'number';
    chance.min = '0';
    chance.max = '100';
    chance.className = 'loadout-chance';
    chance.value = String(item.chance === undefined ? 50 : item.chance);
    chanceWrap.appendChild(chance);
    chanceWrap.appendChild(document.createTextNode('%'));
    head.appendChild(chanceWrap);
    const remove = el('button', 'loadout-remove', '×');
    remove.type = 'button';
    remove.title = 'Удалить сборку';
    remove.dataset.action = 'remove-opponent-loadout';
    head.appendChild(remove);
    row.appendChild(head);

    const grid = el('div', 'loadout-grid');
    const suitField = el('label', 'loadout-field');
    suitField.appendChild(el('span', '', 'Костюм'));
    const suitSelect = document.createElement('select');
    suitSelect.className = 'modal-select loadout-suit';
    fillLoadoutSelect(suitSelect, availableSuits(), item.suit && item.suit.name, function (suit) {
      return Core.displayName('suits', suit.name);
    }, function (option, suit) {
      option.dataset.quality = suit.quality || 'Отмычка';
    });
    if (item.suit && item.suit.name &&
        !availableSuits().some(function (suit) { return suit.name === item.suit.name; })) {
      const option = suitSelect.options[suitSelect.options.length - 1];
      if (option) option.dataset.quality = item.suit.quality || 'Отмычка';
    }
    applySelectQuality(suitSelect);
    suitField.appendChild(suitSelect);
    grid.appendChild(suitField);

    const levelField = el('label', 'loadout-field loadout-field-narrow');
    levelField.appendChild(el('span', '', 'Заточка'));
    const suitLevel = document.createElement('input');
    suitLevel.type = 'number';
    suitLevel.min = '0';
    suitLevel.max = '15';
    suitLevel.className = 'standard-input loadout-suit-level';
    suitLevel.value = String(item.suit && item.suit.level || 0);
    levelField.appendChild(suitLevel);
    grid.appendChild(levelField);

    const weaponField = el('label', 'loadout-field loadout-field-wide');
    weaponField.appendChild(el('span', '', 'Оружие'));
    const weaponSelect = document.createElement('select');
    weaponSelect.className = 'modal-select loadout-weapon';
    fillLoadoutSelect(weaponSelect, availableWeapons(), item.weapon && item.weapon.name, function (weapon) {
      return weaponLabel(weapon);
    }, function (option, weapon) {
      option.dataset.level = String(weapon.level === undefined ? 0 : weapon.level);
      option.dataset.rarity = String(weapon.rarity || 'Отмычка');
      option.dataset.quality = String(weapon.rarity || 'Отмычка');
      option.dataset.qualityValue = String(weapon.quality === undefined ? 50 : weapon.quality);
    });
    if (item.weapon && item.weapon.name &&
        !availableWeapons().some(function (weapon) { return weapon.name === item.weapon.name; })) {
      const option = weaponSelect.options[weaponSelect.options.length - 1];
      if (option) {
        option.value = item.weapon.name;
        option.textContent = weaponLabel(item.weapon);
        option.dataset.level = String(item.weapon.level || 0);
        option.dataset.rarity = String(item.weapon.rarity || 'Отмычка');
        option.dataset.quality = String(item.weapon.rarity || 'Отмычка');
        option.dataset.qualityValue = String(item.weapon.quality === undefined ? 50 : item.weapon.quality);
      }
    }
    applySelectQuality(weaponSelect);
    weaponField.appendChild(weaponSelect);
    grid.appendChild(weaponField);

    const containerField = el('label', 'loadout-field');
    containerField.appendChild(el('span', '', 'Контейнер'));
    const containerSelect = document.createElement('select');
    containerSelect.className = 'modal-select loadout-container';
    fillLoadoutSelect(containerSelect, availableContainers(), item.container, function (value) {
      const name = typeof value === 'string' ? value : value.name;
      return Core.displayName('containers', name);
    }, function (option, value) {
      option.dataset.quality = value && value.quality || 'Отмычка';
    });
    if (item.container &&
        !availableContainers().some(function (container) { return container.name === item.container; })) {
      const option = containerSelect.options[containerSelect.options.length - 1];
      if (option) option.dataset.quality = item.containerQuality || 'Отмычка';
    }
    applySelectQuality(containerSelect);
    containerField.appendChild(containerSelect);
    grid.appendChild(containerField);
    row.appendChild(grid);

    const buffsWrap = el('div', 'loadout-buffs');
    const buffValues = Array.isArray(item.buffs) && item.buffs.length ? item.buffs : [''];
    buffValues.forEach(function (value, index) {
      buffsWrap.appendChild(renderLoadoutBuffField(value, index, item.buffQualities && item.buffQualities[index]));
    });
    row.appendChild(buffsWrap);
    const buffAdd = el('button', 'loadout-buff-add', '+ бафф');
    buffAdd.type = 'button';
    buffAdd.dataset.action = 'add-loadout-buff';
    row.appendChild(buffAdd);
    return row;
  }

  function renderLoadoutBuffField(value, index, quality) {
    const field = el('div', 'loadout-buff-field');
    field.appendChild(el('span', '', 'Бафф ' + (index + 1)));
    const line = el('div', 'loadout-buff-line');
    const select = document.createElement('select');
    select.className = 'modal-select loadout-buff';
    fillLoadoutSelect(select, ['', ...availableBuffs()], value || '', function (item) {
      if (!item) return '—';
      const name = typeof item === 'string' ? item : item.name;
      return Core.displayName('buffs', name);
    }, function (option, item) {
      option.dataset.quality = item && item.quality || 'Отмычка';
    });
    if (value && !availableBuffs().some(function (item) { return item.name === value; })) {
      const option = select.options[select.options.length - 1];
      if (option) option.dataset.quality = quality || 'Отмычка';
    }
    applySelectQuality(select);
    line.appendChild(select);
    const remove = el('button', 'loadout-buff-remove', '×');
    remove.type = 'button';
    remove.title = 'Убрать бафф';
    remove.dataset.action = 'remove-loadout-buff';
    line.appendChild(remove);
    field.appendChild(line);
    return field;
  }

  function renumberLoadoutBuffs(row) {
    $$('.loadout-buff-field', row).forEach(function (field, index) {
      const label = field.querySelector('span');
      if (label) label.textContent = 'Бафф ' + (index + 1);
    });
  }

  function addLoadoutBuff(node) {
    const row = node && node.closest ? node.closest('.loadout-row') : null;
    if (!row) return;
    const wrap = row.querySelector('.loadout-buffs');
    if (!wrap) return;
    wrap.appendChild(renderLoadoutBuffField('', wrap.querySelectorAll('.loadout-buff-field').length));
    renumberLoadoutBuffs(row);
  }

  function closeCustomItem() {
    state.customItemRow = null;
    closeModal('modal-custom-item');
  }

  function openCustomItem(node) {
    const row = node && node.closest ? node.closest('.loadout-row') : null;
    if (!row) return;
    state.customItemRow = row;

    const suitSelect = row.querySelector('.loadout-suit');
    const suitOption = suitSelect && suitSelect.selectedOptions && suitSelect.selectedOptions[0];
    $('custom-suit-name').value = suitSelect ? suitSelect.value : '';
    $('custom-suit-quality').value = suitOption && suitOption.dataset.quality || 'Отмычка';
    const suitLevelInput = row.querySelector('.loadout-suit-level');
    $('custom-suit-level').value = suitLevelInput ? suitLevelInput.value : '0';

    const weaponSelect = row.querySelector('.loadout-weapon');
    const weaponOption = weaponSelect && weaponSelect.selectedOptions && weaponSelect.selectedOptions[0];
    $('custom-weapon-name').value = weaponSelect ? weaponSelect.value : '';
    $('custom-weapon-quality').value = weaponOption && (weaponOption.dataset.rarity || weaponOption.dataset.quality) || 'Отмычка';
    $('custom-weapon-level').value = weaponOption ? (weaponOption.dataset.level || '0') : '0';

    const containerSelect = row.querySelector('.loadout-container');
    const containerOption = containerSelect && containerSelect.selectedOptions && containerSelect.selectedOptions[0];
    $('custom-container-name').value = containerSelect ? containerSelect.value : '';
    $('custom-container-quality').value = containerOption && containerOption.dataset.quality || 'Отмычка';

    const buffsList = $('custom-buffs-list');
    buffsList.innerHTML = '';
    const buffSelects = row.querySelectorAll('.loadout-buff');
    Array.prototype.forEach.call(buffSelects, function (select) {
      const selected = select.selectedOptions && select.selectedOptions[0];
      addCustomBuffRow(select.value, selected && selected.dataset.quality || 'Отмычка');
    });
    if (!buffsList.children.length) addCustomBuffRow('', 'Отмычка');

    ['custom-suit-quality', 'custom-weapon-quality', 'custom-container-quality'].forEach(function (id) {
      const select = $(id);
      if (!select) return;
      applyQualityClass(select, select.value);
      styleSelectOptions(select);
    });
    const modal = $('modal-custom-item');
    if (modal) modal.classList.add('active');
    $('custom-suit-name').focus();
  }

  function addCustomBuffRow(name, quality) {
    const list = $('custom-buffs-list');
    if (!list) return;
    const row = el('div', 'custom-buff-row');
    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'modal-textarea custom-buff-name';
    input.maxLength = 40;
    input.placeholder = 'Название баффа';
    input.value = name || '';
    const select = document.createElement('select');
    select.className = 'modal-select custom-buff-quality';
    Core.RARITIES.forEach(function (item) {
      select.appendChild(new Option(item, item));
    });
    select.value = quality || 'Отмычка';
    applyQualityClass(select, select.value);
    styleSelectOptions(select);
    const remove = el('button', 'btn-delete-mode', '×');
    remove.type = 'button';
    remove.dataset.action = 'remove-custom-buff';
    remove.title = 'Убрать бафф';
    row.appendChild(input);
    row.appendChild(select);
    row.appendChild(remove);
    list.appendChild(row);
  }

  function removeCustomBuff(node) {
    const row = node && node.closest ? node.closest('.custom-buff-row') : null;
    if (row) row.remove();
  }

  function addOptionToSelect(select, name, quality, level, numericQuality) {
    if (!select || !name) return;
    let option = Array.prototype.find.call(select.options, function (item) { return item.value === name; });
    if (!option) {
      option = document.createElement('option');
      option.value = name;
      select.appendChild(option);
    }
    if (select.classList.contains('loadout-weapon')) {
      option.textContent = weaponLabel({ name: name, level: level });
    } else {
      option.textContent = name;
    }
    option.dataset.quality = quality || 'Отмычка';
    option.dataset.level = String(level || 0);
    if (numericQuality !== undefined) option.dataset.qualityValue = String(numericQuality);
    option.style.color = getQualityColor(quality);
    option.style.backgroundColor = '#0d0a0a';
    select.value = name;
    applySelectQuality(select);
    styleSelectOptions(select);
  }

  function confirmCustomItem() {
    const row = state.customItemRow;
    if (!row) return;
    const suitName = $('custom-suit-name').value.trim();
    const weaponName = $('custom-weapon-name').value.trim();
    const containerName = $('custom-container-name').value.trim();
    if (!suitName || !weaponName || !containerName) {
      showToast('Заполните бронекостюм, оружие и контейнер', 'error');
      return;
    }
    const suitQuality = $('custom-suit-quality').value;
    const suitLevel = Core.clamp(parseInt($('custom-suit-level').value, 10) || 0, 0, 15);
    const weaponQuality = $('custom-weapon-quality').value;
    const weaponLevel = Core.clamp(parseInt($('custom-weapon-level').value, 10) || 0, 0, 15);
    const containerQuality = $('custom-container-quality').value;

    addOptionToSelect(row.querySelector('.loadout-suit'), suitName, suitQuality, suitLevel);
    const levelInput = row.querySelector('.loadout-suit-level');
    if (levelInput) levelInput.value = String(suitLevel);
    addOptionToSelect(row.querySelector('.loadout-weapon'), weaponName, weaponQuality, weaponLevel, 50);
    addOptionToSelect(row.querySelector('.loadout-container'), containerName, containerQuality, 0);

    const buffRows = $$('#custom-buffs-list .custom-buff-row');
    const buffValues = [];
    buffRows.forEach(function (buffRow) {
      const name = buffRow.querySelector('.custom-buff-name').value.trim();
      const quality = buffRow.querySelector('.custom-buff-quality').value;
      if (name) buffValues.push({ name: name, quality: quality });
    });

    const wrap = row.querySelector('.loadout-buffs');
    wrap.innerHTML = '';
    buffValues.forEach(function (buff, index) {
      wrap.appendChild(renderLoadoutBuffField(buff.name, index, buff.quality));
      const select = wrap.querySelectorAll('.loadout-buff')[index];
      addOptionToSelect(select, buff.name, buff.quality, 0);
    });
    renumberLoadoutBuffs(row);
    closeCustomItem();
  }

  function removeLoadoutBuff(node) {
    const field = node && node.closest ? node.closest('.loadout-buff-field') : null;
    if (!field) return;
    const row = field.closest('.loadout-row');
    field.remove();
    if (row) renumberLoadoutBuffs(row);
  }

  function renumberLoadouts() {
    $$('#new-opp-loadouts-list .loadout-row').forEach(function (row, index) {
      const title = row.querySelector('.loadout-title');
      if (title) title.textContent = 'Сборка ' + (index + 1);
    });
  }

  function renderOpponentLoadouts(loadouts) {
    const list = $('new-opp-loadouts-list');
    if (!list) return;
    list.innerHTML = '';
    const source = Array.isArray(loadouts) && loadouts.length ? loadouts : [loadoutDefault()];
    source.forEach(function (loadout, index) {
      list.appendChild(renderLoadoutRow(loadout, index));
    });
    updateWeaponMode();
  }

  function addOpponentLoadout() {
    const list = $('new-opp-loadouts-list');
    if (!list) return;
    const index = list.querySelectorAll('.loadout-row').length;
    list.appendChild(renderLoadoutRow(loadoutDefault(), index));
    renumberLoadouts();
    updateWeaponMode();
  }

  function removeOpponentLoadout(node) {
    const row = node && node.closest ? node.closest('.loadout-row') : null;
    if (!row) return;
    row.remove();
    renumberLoadouts();
  }

  function collectOpponentLoadouts() {
    const rows = $$('#new-opp-loadouts-list .loadout-row');
    return rows.map(function (row, index) {
      const suitSelect = row.querySelector('.loadout-suit');
      const levelInput = row.querySelector('.loadout-suit-level');
      const suitOption = suitSelect && suitSelect.selectedOptions && suitSelect.selectedOptions[0];
      const weaponSelect = row.querySelector('.loadout-weapon');
      const containerSelect = row.querySelector('.loadout-container');
      const containerOption = containerSelect && containerSelect.selectedOptions && containerSelect.selectedOptions[0];
      const chanceInput = row.querySelector('.loadout-chance');
      const option = weaponSelect && weaponSelect.selectedOptions && weaponSelect.selectedOptions[0];
      const buffSelects = Array.prototype.slice.call(row.querySelectorAll('.loadout-buff'));
      const buffs = buffSelects.map(function (select) { return select.value; }).filter(Boolean);
      const buffQualities = buffSelects.filter(function (select) { return select.value; }).map(function (select) {
        const selected = select.selectedOptions && select.selectedOptions[0];
        return selected && selected.dataset.quality || 'Отмычка';
      });
      return {
        index: index,
        suit: {
          name: suitSelect ? suitSelect.value : '',
          level: Core.clamp(parseInt(levelInput && levelInput.value, 10) || 0, 0, 15),
          quality: suitOption && suitOption.dataset.quality || 'Отмычка'
        },
        weapon: {
          name: option ? option.value : '',
          level: option ? option.dataset.level : 0,
          rarity: option ? option.dataset.rarity : 'Отмычка',
          quality: option ? option.dataset.qualityValue : 50
        },
        container: containerSelect ? containerSelect.value : '',
        containerQuality: containerOption && containerOption.dataset.quality || 'Отмычка',
        buffs: buffs,
        buffQualities: buffQualities,
        chance: Core.clamp(parseInt(chanceInput && chanceInput.value, 10) || 0, 0, 100)
      };
    });
  }

  function validateLoadouts(loadouts) {
    if (!loadouts.length) return 'Добавьте хотя бы одну сборку.';
    for (const item of loadouts) {
      if (!item.suit.name) return 'Сборка ' + (item.index + 1) + ': нет костюма.';
      if (!item.weapon.name) return 'Сборка ' + (item.index + 1) + ': нет оружия.';
      if (!item.container) return 'Сборка ' + (item.index + 1) + ': нет контейнера.';
      if (!item.buffs.length || new Set(item.buffs).size !== item.buffs.length) {
        return 'Сборка ' + (item.index + 1) + ': выберите баффы без повторов.';
      }
    }
    return '';
  }

  function updateWeaponMode() {
    const mode = $('new-opp-weapon-mode') ? $('new-opp-weapon-mode').value : 'random';
    $$('#new-opp-loadouts-list .loadout-chance').forEach(function (input) {
      input.disabled = mode !== 'chance';
    });
  }

  function resetOpponentForm() {
    const nameInput = $('new-opp-name');
    if (nameInput) nameInput.value = '';
    const cause = $('new-opp-cause');
    if (cause) cause.value = 'Head wound';
    const faction = $('new-opp-faction');
    if (faction) faction.value = faction.options.length ? faction.options[0].value : '';
    const mode = $('new-opp-weapon-mode');
    if (mode) mode.value = 'random';
    renderOpponentLoadouts([]);
    const fileInput = $('new-opp-avatar-file');
    if (fileInput) fileInput.value = '';
    setPendingAvatar(null);
  }

  function openCreateOpponent() {
    state.editingOpponentId = null;
    renderCustomOpponentOptions();
    resetOpponentForm();
    const title = $('opponent-modal-title');
    if (title) title.textContent = 'Новый кастомный противник';
    const submit = $('opponent-submit-btn');
    if (submit) submit.textContent = 'Создать противника';
    const modal = $('modal-create-opponent');
    if (modal) modal.classList.add('active');
    const nameInput = $('new-opp-name');
    if (nameInput && nameInput.focus) nameInput.focus();
  }

  function ensureSelectValue(select, value) {
    if (!select || !value) return;
    if (!Array.prototype.some.call(select.options, function (option) { return option.value === value; })) {
      const option = document.createElement('option');
      option.value = value;
      option.textContent = value;
      select.appendChild(option);
    }
    select.value = value;
  }

  function closeOpponentModal() {
    state.editingOpponentId = null;
    closeModal('modal-create-opponent');
  }

  function openEditOpponent(id) {
    const opponent = (state.customOpponents || []).find(function (item) {
      return (item.id || item.file) === id;
    });
    if (!opponent) { showToast('Противник не найден', 'error'); return; }
    openCreateOpponent();
    state.editingOpponentId = id;
    const title = $('opponent-modal-title');
    if (title) title.textContent = 'Редактирование противника';
    const submit = $('opponent-submit-btn');
    if (submit) submit.textContent = 'Сохранить изменения';

    if ($('new-opp-name')) $('new-opp-name').value = opponent.name || '';
    ensureSelectValue($('new-opp-faction'), opponent.faction || '');
    ensureSelectValue($('new-opp-cause'), opponent.cause || 'Head wound');

    const loadouts = Array.isArray(opponent.loadoutVariants) && opponent.loadoutVariants.length
      ? opponent.loadoutVariants
      : (opponent.weaponVariants && opponent.weaponVariants.length
        ? opponent.weaponVariants.map(function (weapon) {
          return {
            suit: opponent.suit,
            weapon: weapon,
            container: opponent.container,
            buffs: opponent.buffs,
            chance: weapon.chance
          };
        })
        : [{
          suit: opponent.suit,
          weapon: opponent.weapon,
          container: opponent.container,
          buffs: opponent.buffs,
          chance: 50
        }]);
    renderOpponentLoadouts(loadouts);
    if ($('new-opp-weapon-mode')) $('new-opp-weapon-mode').value = opponent.weaponMode === 'chance' ? 'chance' : 'random';
    updateWeaponMode();

    const label = $('new-opp-avatar-name');
    if (label) label.textContent = opponent.avatarUrl ? 'Текущий аватар (в ZIP)' : 'Файл не выбран';
    const fileInput = $('new-opp-avatar-file');
    if (fileInput) fileInput.value = '';
  }

  async function createCustomOpponent() {
    const nameInput = $('new-opp-name');
    const name = nameInput ? nameInput.value.trim() : '';
    if (!name) { showToast('Введите имя противника', 'error'); return; }

    const faction = $('new-opp-faction') ? $('new-opp-faction').value : '';
    if (!faction) { showToast('Нет фракций: добавьте их в «Обмундирование → Фракции»', 'error'); return; }
    const loadoutRows = collectOpponentLoadouts();
    const loadoutError = validateLoadouts(loadoutRows);
    if (loadoutError) { showToast(loadoutError, 'error'); return; }
    const loadouts = loadoutRows.map(function (item) {
      return Core.normalizeLoadoutVariant({
        suit: item.suit,
        weapon: item.weapon,
        container: item.container,
        containerQuality: item.containerQuality,
        buffs: item.buffs,
        buffQualities: item.buffQualities,
        chance: item.chance
      });
    });
    const first = loadouts[0];

    const avatarFile = state.pendingAvatar ? state.pendingAvatar.file : null;
    let avatarBase64 = '';
    let avatarFileName = 'avatar.png';
    if (avatarFile) {
      try {
        avatarBase64 = await Bridge.readFileAsBase64(avatarFile);
        const dot = avatarFile.name.lastIndexOf('.');
        const ext = dot >= 0 ? avatarFile.name.slice(dot + 1).toLowerCase().replace(/[^a-z0-9]/g, '') : 'png';
        avatarFileName = 'avatar.' + (['png', 'jpg', 'jpeg', 'webp', 'gif', 'avif', 'bmp', 'webm', 'mp4', 'm4v', 'ogv'].indexOf(ext) >= 0 ? ext : 'png');
      } catch (e) {
        showToast('Не удалось прочитать изображение: ' + e.message, 'error');
        return;
      }
    }

    const opponent = {
      name: name,
      faction: faction,
      suit: first.suit,
      weapon: first.weapon,
      weaponVariants: loadouts.map(function (item) { return item.weapon; }),
      loadoutVariants: loadouts,
      weaponMode: $('new-opp-weapon-mode') ? $('new-opp-weapon-mode').value : 'random',
      container: first.container,
      cause: $('new-opp-cause') ? $('new-opp-cause').value : 'Head wound',
      buffs: first.buffs
    };

    const toml = Core.buildOpponentToml(opponent, avatarFileName);
    const payload = JSON.stringify({
      name: name,
      toml: toml,
      avatarFileName: avatarFileName,
      avatarBase64: avatarBase64,
      editId: state.editingOpponentId || ''
    });

    const res = Bridge.saveCustomOpponent(payload);
    if (!res || !res.ok) {
      showToast((res && res.message) || 'Не удалось сохранить противника', 'error');
      return;
    }
    if (res.bootstrap) applyBootstrap(res.bootstrap, { keepLocal: true, silentWarnings: true });
    state.editingOpponentId = null;
    resetOpponentForm();
    closeModal('modal-create-opponent');
    renderCustomOpponentsList();
    showToast(res.message || ('Противник «' + name + '» сохранён'));
  }

  function renderCustomOpponentsList() {
    renderCustomOpponentChance();
    const container = $('settings-custom-opponents-list');
    if (!container) return;
    container.innerHTML = '';
    const opponents = state.customOpponents || [];
    if (!opponents.length) {
      container.appendChild(el('li', 'muted text-center empty-hint', 'Нет кастомных противников.'));
      return;
    }
    opponents.forEach(function (opponent) {
      const id = opponent.id || opponent.file || opponent.name;
      const item = el('li', 'custom-opponent-item');
      const thumbWrapper = el('div', 'opp-thumbnail-wrapper');
      thumbWrapper.title = opponent.file || '';
      const media = opponent.avatarUrl || state.defaultAvatarUrl;
      if (isVideoUrl(media)) {
        const video = document.createElement('video');
        video.className = 'opp-thumbnail-img';
        video.src = media;
        video.muted = true;
        video.loop = true;
        video.autoplay = true;
        video.playsInline = true;
        thumbWrapper.appendChild(video);
      } else {
        const img = document.createElement('img');
        img.className = 'opp-thumbnail-img';
        img.src = media;
        img.alt = opponent.name;
        thumbWrapper.appendChild(img);
      }
      item.appendChild(thumbWrapper);

      const specs = el('div', 'opp-specs');
      const nameLine = el('div', 'opp-name-line');
      const nameText = el('span', 'opp-name', '[' + Core.displayName('factions', opponent.faction) + '] ' + opponent.name);
      nameText.title = opponent.file || '';
      nameLine.appendChild(nameText);
      specs.appendChild(nameLine);

      const loadouts = opponent.loadoutVariants && opponent.loadoutVariants.length
        ? opponent.loadoutVariants
        : [{
          suit: opponent.suit,
          weapon: opponent.weapon,
          container: opponent.container,
          buffs: opponent.buffs,
          chance: 0
        }];
      let preview = state.opponentLoadoutPreview[id] || 0;
      if (preview >= loadouts.length) preview = 0;
      const current = loadouts[preview];
      const specsLine = el('div', 'opp-specs-line');
      const suitQuality = poolQuality('suits', current.suit.name) || current.suit.quality;
      const containerQuality = poolQuality('containers', current.container) || current.containerQuality;
      const buildButton = el('button', 'opp-weapon-switch', weaponLabel(current.weapon));
      if (current.weapon.rarity) buildButton.classList.add(Core.qualityClass(current.weapon.rarity));
      buildButton.type = 'button';
      buildButton.dataset.action = 'cycle-opponent-loadout';
      buildButton.dataset.id = id;
      buildButton.title = loadouts.length > 1
        ? 'Нажмите, чтобы сменить сборку:\n' + loadouts.map(function (loadout, index) {
          return (index + 1) + '. ' + Core.displayName('suits', loadout.suit.name) +
            (Core.formatUpgrade(loadout.suit.level) ? ' ' + Core.formatUpgrade(loadout.suit.level) : '') +
            ' / ' + weaponLabel(loadout.weapon) + ' / ' +
            Core.displayName('containers', loadout.container) + ' / ' +
            loadout.buffs.map(function (buff) { return Core.displayName('buffs', buff); }).join(', ');
        }).join('\n')
        : 'Сборка противника';
      specsLine.appendChild(buildButton);
      specsLine.appendChild(document.createTextNode(' / '));
      const suitPart = el('span', 'opp-gear-name',
        Core.displayName('suits', current.suit.name) +
        (Core.formatUpgrade(current.suit.level) ? ' ' + Core.formatUpgrade(current.suit.level) : ''));
      if (suitQuality) suitPart.classList.add(Core.qualityClass(suitQuality));
      specsLine.appendChild(suitPart);
      specsLine.appendChild(document.createTextNode(' / '));
      const containerPart = el('span', 'opp-gear-name', Core.displayName('containers', current.container));
      if (containerQuality) containerPart.classList.add(Core.qualityClass(containerQuality));
      specsLine.appendChild(containerPart);
      if (loadouts.length > 1) {
        const counter = el('button', 'opp-variant-counter', (preview + 1) + '/' + loadouts.length);
        counter.type = 'button';
        counter.dataset.action = 'cycle-opponent-loadout';
        counter.dataset.id = id;
        counter.title = 'Сменить сборку';
        specsLine.appendChild(counter);
      }
      specs.appendChild(specsLine);
      item.appendChild(specs);

      const priority = el('label', 'opponent-priority');
      priority.appendChild(document.createTextNode('Приоритет '));
      const priorityInput = document.createElement('input');
      priorityInput.type = 'number';
      priorityInput.min = '1';
      priorityInput.max = '100';
      priorityInput.value = String((state.settings.opponentPriorities || {})[id] || 1);
      priorityInput.dataset.opponentPriority = id;
      priority.appendChild(priorityInput);
      item.appendChild(priority);

      const actions = el('div', 'opp-actions');
      const edit = el('button', 'btn-edit-opponent', 'Изменить');
      edit.type = 'button';
      edit.dataset.action = 'edit-opponent';
      edit.dataset.id = id;
      actions.appendChild(edit);
      const remove = el('button', 'btn-delete-mode', 'Удалить');
      remove.type = 'button';
      remove.dataset.action = 'delete-opponent';
      remove.dataset.id = id;
      actions.appendChild(remove);
      item.appendChild(actions);
      container.appendChild(item);
    });
  }

  function cycleOpponentLoadout(id) {
    const opponent = (state.customOpponents || []).find(function (item) {
      return (item.id || item.file || item.name) === id;
    });
    if (!opponent) return;
    const loadouts = opponent.loadoutVariants && opponent.loadoutVariants.length
      ? opponent.loadoutVariants
      : [opponent];
    if (loadouts.length < 2) return;
    state.opponentLoadoutPreview[id] = ((state.opponentLoadoutPreview[id] || 0) + 1) % loadouts.length;
    renderCustomOpponentsList();
  }

  async function deleteCustomOpponent(id) {
    const opponent = state.customOpponents.find(function (o) { return (o.id || o.file) === id; });
    if (!opponent) return;
    if (!(await showConfirm('Удалить кастомного противника «' + opponent.name + '»?'))) return;
    const res = Bridge.deleteCustomOpponent(id);
    if (!res || !res.ok) {
      showToast((res && res.message) || 'Не удалось удалить противника', 'error');
      return;
    }
    if (res.bootstrap) applyBootstrap(res.bootstrap, { keepLocal: true, silentWarnings: true });
    renderCustomOpponentsList();
    showToast('Противник удалён');
  }

  // --- sound packs ---------------------------------------------------------

  function renderSoundpackSelector() {
    const selector = $('soundpack-selector');
    if (!selector) return;
    selector.innerHTML = '';
    state.soundPacks.forEach(function (pack) {
      selector.appendChild(new Option(pack.name, pack.id));
    });
    selector.value = state.settings.activeSoundPackId;
    if (selector.value !== state.settings.activeSoundPackId && state.soundPacks.length) {
      selector.value = state.soundPacks[0].id;
    }
  }

  async function deleteSelectedSoundpack() {
    const selector = $('soundpack-selector');
    const value = selector ? selector.value : '';
    if (value === 'Default') {
      showToast('Стандартный пак нельзя удалить', 'info');
      return;
    }
    const pack = state.soundPacks.find(function (p) { return p.id === value; });
    if (!pack) return;
    if (!(await showConfirm('Удалить пак «' + pack.name + '»?'))) return;
    const res = Bridge.deleteSoundpack(value);
    if (!res || !res.ok) {
      showToast((res && res.message) || 'Не удалось удалить пак', 'error');
      return;
    }
    if (res.bootstrap) applyBootstrap(res.bootstrap, { keepLocal: true, silentWarnings: true });
    if (res.bootstrap) state.settings.activeSoundPackId = 'Default';
    ensureActiveSoundPack();
    saveSettingsNow();
    renderSoundpackSelector();
    warmAudioCache();
    showToast('Пак удалён');
  }

  async function importSoundpackFile(file) {
    if (!file) return;
    try {
      const base64 = await Bridge.readFileAsBase64(file);
      const res = Bridge.importSoundpack(file.name, base64);
      if (!res || !res.ok) {
        showToast((res && res.message) || 'Не удалось загрузить пак звуков', 'error');
        return;
      }
      if (res.bootstrap) applyBootstrap(res.bootstrap, { keepLocal: true, silentWarnings: true });
      if (res.packId) state.settings.activeSoundPackId = res.packId;
      ensureActiveSoundPack();
      saveSettingsNow();
      renderSoundpackSelector();
      warmAudioCache();
      showToast(res.message || 'Пак звуков загружен');
    } catch (e) {
      showError(e, 'Звук');
    }
  }

  // --- data import / export ------------------------------------------------

  const DATA_ARCHIVE_LABELS = {
    settings: 'Настройки',
    profile: 'Статистика',
    pools: 'Пулы противников',
    data: 'Служебные data-файлы',
    wallpapers: 'Обои',
    avatars: 'Аватары',
    opponents: 'Кастомные противники',
    soundpacks: 'Звуковые паки'
  };

  function openExportData() {
    const modal = $('modal-export-data');
    if (modal) modal.classList.add('active');
  }

  function closeExportData() {
    closeModal('modal-export-data');
  }

  function exportDataConfirm() {
    const options = {};
    Object.keys(DATA_ARCHIVE_LABELS).forEach(function (key) {
      const input = $('export-' + key);
      options[key] = Boolean(input && input.checked);
    });
    if (!Object.keys(options).some(function (key) { return options[key]; })) {
      showToast('Выберите хотя бы один раздел', 'error');
      return;
    }
    saveSettingsNow();
    const res = Bridge.exportDataArchive(JSON.stringify(options));
    if (!res || !res.ok) {
      showToast((res && res.message) || 'Не удалось экспортировать данные', 'error');
      return;
    }
    closeExportData();
    setStatus(res.path ? 'экспортировано: ' + res.path : 'данные экспортированы');
    showToast(res.message || 'Данные экспортированы');
  }

  async function inspectDataArchiveFile(file) {
    if (!file) return;
    setStatus('чтение архива...');
    try {
      const base64 = await Bridge.readFileAsBase64(file);
      const res = Bridge.inspectDataArchive(file.name, base64);
      if (!res || !res.ok) {
        setStatus('ошибка чтения архива');
        showToast((res && res.message) || 'Не удалось прочитать архив', 'error');
        return;
      }
      const available = (res.available || []).filter(function (key) { return DATA_ARCHIVE_LABELS[key]; });
      if (!available.length) {
        setStatus('в архиве нет известных данных');
        showToast('В архиве нет данных Report Trainer', 'error');
        return;
      }
      state.pendingArchive = { fileName: file.name, base64: base64, available: available };
      setText('import-archive-name', file.name);
      const container = $('import-categories');
      if (container) {
        container.innerHTML = '';
        available.forEach(function (key) {
          const label = buildCheckbox(key, DATA_ARCHIVE_LABELS[key]);
          const input = label.querySelector('input');
          if (input) {
            input.id = 'import-' + key;
            input.checked = true;
          }
          container.appendChild(label);
        });
      }
      const modal = $('modal-import-data');
      if (modal) modal.classList.add('active');
    } catch (e) {
      setStatus('ошибка чтения архива');
      showError(e, 'Архив');
    }
  }

  function closeImportData() {
    state.pendingArchive = null;
    closeModal('modal-import-data');
  }

  function importDataConfirm() {
    if (!state.pendingArchive) return;
    const categories = [];
    state.pendingArchive.available.forEach(function (key) {
      const input = $('import-' + key);
      if (input && input.checked) categories.push(key);
    });
    if (!categories.length) {
      showToast('Выберите хотя бы один раздел', 'error');
      return;
    }
    const res = Bridge.importDataArchive(
      state.pendingArchive.fileName,
      state.pendingArchive.base64,
      categories.join(',')
    );
    if (!res || !res.ok) {
      showToast((res && res.message) || 'Не удалось импортировать данные', 'error');
      return;
    }
    if (res.bootstrap) applyBootstrap(res.bootstrap, { silentWarnings: true });
    applyTheme();
    updateTimerPositionClass();
    closeImportData();
    setStatus('импортировано из архива');
    showToast(res.message || 'Данные импортированы');
  }

  function reloadData() {
    const res = Bridge.rescan();
    if (!res || !res.ok || !res.bootstrap) {
      showToast((res && res.message) || 'Не удалось перечитать данные', 'error');
      return;
    }
    applyBootstrap(res.bootstrap, { keepLocal: true, silentWarnings: true });
    showToast('Данные перечитаны');
  }

  async function factoryReset() {
    if (!(await showConfirm('Удалить настройки, статистику и пользовательские ассеты? Вернуть заводское состояние?'))) return;
    const res = Bridge.factoryReset();
    if (!res || !res.ok || !res.bootstrap) {
      showToast((res && res.message) || 'Не удалось сбросить данные', 'error');
      return;
    }
    applyBootstrap(res.bootstrap, { silentWarnings: true });
    showScreen('menu');
    showToast('Все данные сброшены');
  }

  async function copyOpponentName() {
    if (!state.activeOpponent) return;
    const res = Bridge.copyText(state.activeOpponent.name);
    if (res && res.ok) showToast('Имя «' + state.activeOpponent.name + '» скопировано');
    else showToast((res && res.message) || 'Не удалось скопировать имя', 'error');
  }

  // --- settings files ------------------------------------------------------

  function handleFileInput(input) {
    const kind = input.dataset.file;
    const file = input.files && input.files[0];
    if (!file) return;
    if (kind === 'data-archive') inspectDataArchiveFile(file);
    else if (kind === 'soundpack-import') importSoundpackFile(file);
    else if (kind === 'wallpaper') importWallpaperFile(file);
    else if (kind === 'opponent-avatar') setPendingAvatar(file);
    input.value = '';
  }

  // --- action dispatch -----------------------------------------------------

  const ACTIONS = {
    'dialog-ok': function () {
      const input = $('dialog-input');
      closeDialog(input && input.style.display !== 'none' ? input.value : true);
    },
    'dialog-cancel': function () { closeDialog(null); },
    'start-training': function (node) { startTraining(node.dataset.mode || 'basic'); },
    'open-custom-runs': function () { state.settingsTab = 'modes'; showScreen('settings'); },
    'open-training-settings': openTrainingSettings,
    'close-training-settings': closeTrainingSettings,
    'show-screen': function (node) { showScreen(node.dataset.screen || 'menu'); },
    'exit-app': function () { saveSettingsNow(); Bridge.exit(); },
    'copy-name': copyOpponentName,
    'open-report': openReportModal,
    'close-report': function () { closeModal('modal-report'); },
    'submit-report': function () { submitReport(); },
    'close-sent': closeSentModal,
    'close-fight': function () { closeModal('modal-fight'); },
    'fight-details': function () { buildFightDetails(); const modal = $('modal-fight'); if (modal) modal.classList.add('active'); },
    'respawn': function () { finishAttempt(false); },
    'retry-training': function () { if (state.activeMode) startTraining(state.activeMode.id || state.activeMode.name); },
    'open-guide': function () {
      Bridge.openUrl('https://stalcraft.net/');
    },
    'countdown-down': function () { adjustCountdown(-1); },
    'countdown-up': function () { adjustCountdown(1); },
    'respawn-down': function () { adjustRespawn(-1); },
    'respawn-up': function () { adjustRespawn(1); },
    'reset-stats': resetProfileStats,
    'theme-reset': resetTheme,
    'theme-save': saveCurrentTheme,
    'theme-delete': deleteSelectedTheme,
    'pool-add': function (node) { addPoolItem(node.dataset.pool); },
    'pool-remove': function (node) { removePoolItem(node.dataset.pool, node.dataset.value); },
    'standard-subtab': function (node) { setStandardSubtab(node.dataset.standardTab); },
    'select-wallpaper': function (node) { selectWallpaper(node.dataset.id); },
    'delete-wallpaper': function (node) { deleteWallpaper(node.dataset.id); },
    'wallpaper-random': function () { selectWallpaper('random'); },
    'soundpack-delete': deleteSelectedSoundpack,
    'open-create-run': openCreateRun,
    'close-create-run': function () { closeModal('modal-create-run'); },
    'create-run-confirm': function () { createCustomRun(); },
    'add-run-reason': addCustomRunReason,
    'run-mode': function (node) { startTraining(node.dataset.id); },
    'delete-mode': function (node) { deleteCustomRun(node.dataset.id); },
    'open-create-opponent': openCreateOpponent,
    'close-create-opponent': closeOpponentModal,
    'create-opponent': function () { createCustomOpponent(); },
    'edit-opponent': function (node) { openEditOpponent(node.dataset.id); },
    'cycle-opponent-loadout': function (node) { cycleOpponentLoadout(node.dataset.id); },
    'add-opponent-loadout': addOpponentLoadout,
    'remove-opponent-loadout': removeOpponentLoadout,
    'add-loadout-buff': addLoadoutBuff,
    'remove-loadout-buff': removeLoadoutBuff,
    'open-custom-item': openCustomItem,
    'close-custom-item': closeCustomItem,
    'confirm-custom-item': confirmCustomItem,
    'add-custom-buff': function () { addCustomBuffRow('', 'Отмычка'); },
    'remove-custom-buff': removeCustomBuff,
    'delete-opponent': function (node) { deleteCustomOpponent(node.dataset.id); },
    'reload-data': reloadData,
    'open-export-data': openExportData,
    'close-export-data': closeExportData,
    'export-data-confirm': exportDataConfirm,
    'close-import-data': closeImportData,
    'import-data-confirm': importDataConfirm,
    'factory-reset': factoryReset,
    'open-folder': function (node) {
      const res = Bridge.openFolder(node.dataset.folder || 'base');
      if (!res || !res.ok) showToast((res && res.message) || 'Не удалось открыть папку', 'error');
    }
  };

  function handleAction(event) {
    const node = event.target.closest('[data-action]');
    if (!node) return;
    const action = node.dataset.action;
    if (node.tagName === 'BUTTON' && node.disabled) return;
    const handler = ACTIONS[action];
    if (!handler) {
      console.warn('Unknown action:', action);
      return;
    }
    if (action !== 'open-report' || true) playSound('button_click');
    try {
      handler(node, event);
    } catch (e) {
      showError(e, 'Действие ' + action);
    }
  }

  function handleChange(event) {
    const target = event.target;
    if (!target) return;
    if (target.dataset && target.dataset.color) {
      updateThemeColor(target.dataset.color, target.value);
      return;
    }
    if (target.id === 'theme-selector') {
      applySelectedTheme(target.value);
      return;
    }
    if (target.id === 'setting-crt') {
      state.settings.crtEnabled = Boolean(target.checked);
      applyDisplaySettings();
      saveSettingsNow();
      return;
    }
    if (target.id === 'wallpaper-fit') {
      state.settings.wallpaperFit = target.value === 'contain' ? 'contain' : 'cover';
      applyDisplaySettings();
      saveSettingsNow();
      return;
    }
    if (target.id === 'report-reason-select' || target.id === 'block-player-checkbox') {
      updateReportValidation();
      return;
    }
    if (target.id === 'setting-use-custom-opponents') {
      state.settings.useCustomOpponents = Boolean(target.checked);
      const chanceInput = $('standard-custom-chance');
      if (chanceInput) chanceInput.disabled = !target.checked;
      saveSettingsNow();
      return;
    }
    if (target.id === 'standard-custom-chance') {
      state.settings.customOpponentChance = Core.clamp(parseInt(target.value, 10) || 0, 0, 100);
      target.value = state.settings.customOpponentChance;
      saveSettingsNow();
      return;
    }
    if (target.id === 'new-opp-weapon-mode') {
      updateWeaponMode();
      return;
    }
    if (target.matches && target.matches('.loadout-suit, .loadout-weapon, .loadout-container, .loadout-buff')) {
      applySelectQuality(target);
      return;
    }
    if (['pool-weapon-rarity', 'pool-suit-quality', 'pool-container-quality', 'pool-buff-quality'].indexOf(target.id) >= 0) {
      applyQualityClass(target, target.value);
      styleSelectOptions(target);
      return;
    }
    if (target.dataset && target.dataset.opponentPriority) {
      const id = target.dataset.opponentPriority;
      const value = Core.clamp(parseInt(target.value, 10) || 1, 1, 100);
      state.settings.opponentPriorities[id] = value;
      target.value = value;
      saveSettingsNow();
      return;
    }
    if (target.dataset && target.dataset.standard) {
      return;
    }
    if (target.dataset && target.dataset.standardBuff !== undefined) {
      return;
    }
    if (['custom-suit-quality', 'custom-weapon-quality', 'custom-container-quality'].indexOf(target.id) >= 0 ||
        (target.classList && target.classList.contains('custom-buff-quality'))) {
      applyQualityClass(target, target.value);
      styleSelectOptions(target);
      return;
    }
    if (target.id === 'timer-position-select') {
      setTimerPosition(target.value);
      return;
    }
    if (target.id === 'soundpack-selector') {
      state.settings.activeSoundPackId = target.value;
      saveSettingsNow();
      warmAudioCache();
      playSound('report_success');
      showToast('Пак звуков выбран');
      return;
    }
    if (target.dataset && target.dataset.volume) {
      const value = Core.clamp(parseFloat(target.value), 0, 1);
      state.settings.volumes[target.dataset.volume] = value;
      updateVolumeLabel(target.dataset.volume, value);
      saveSettings();
      return;
    }
    if (target.dataset && target.dataset.file) {
      handleFileInput(target);
    }
  }

  function handleInput(event) {
    const target = event.target;
    if (!target) return;
    if (target.dataset && target.dataset.volume) {
      state.settings.volumes[target.dataset.volume] = Core.clamp(parseFloat(target.value), 0, 1);
      updateVolumeLabel(target.dataset.volume, state.settings.volumes[target.dataset.volume]);
      saveSettings();
      return;
    }
    if (target.id === 'ui-scale') {
      state.settings.uiScale = Core.clamp(parseInt(target.value, 10) || 100, 70, 100);
      applyDisplaySettings();
      saveSettings();
      return;
    }
    if (target.id === 'wallpaper-blur') {
      state.settings.wallpaperBlur = Core.clamp(parseInt(target.value, 10) || 0, 0, 20);
      applyDisplaySettings();
      saveSettings();
      return;
    }
    if (target.id === 'wallpaper-brightness') {
      state.settings.wallpaperBrightness = Core.clamp(parseInt(target.value, 10) || 80, 30, 150);
      applyDisplaySettings();
      saveSettings();
      return;
    }
    if (target.id === 'report-description') {
      setText('char-counter', 250 - target.value.length);
      return;
    }
    if (target.id === 'report-reason-select' || target.id === 'block-player-checkbox') {
      updateReportValidation();
    }
  }

  function handleKeyDown(event) {
    const dialog = $('modal-dialog');
    if (dialog && dialog.classList.contains('active')) {
      if (event.key === 'Escape') {
        event.preventDefault();
        closeDialog(null);
        return;
      }
      if (event.key === 'Enter') {
        event.preventDefault();
        const input = $('dialog-input');
        closeDialog(input && input.style.display !== 'none' ? input.value : true);
        return;
      }
    }
    const key = event.key;
    if (key === 'F11') {
      event.preventDefault();
      Bridge.toggleFullscreen();
      return;
    }
    if (key === 'Escape') {
      const modal = document.querySelector('.modal-overlay.active');
      if (modal) {
        event.preventDefault();
        closeModal(modal.id);
        return;
      }
      if (state.screen === 'settings' || state.screen === 'result' || state.screen === 'death' || state.screen === 'countdown') {
        event.preventDefault();
        exitToMenu();
      }
      return;
    }
    if (key === 'Enter') {
      const active = document.activeElement;
      if (active && active.tagName === 'TEXTAREA') return;
      if ($('modal-report').classList.contains('active')) {
        event.preventDefault();
        submitReport();
      } else if ($('modal-sent').classList.contains('active')) {
        event.preventDefault();
        closeSentModal();
      }
      return;
    }
    if ((key === 'r' || key === 'R' || key === 'к' || key === 'К') && state.screen === 'death' && !isModalOpen()) {
      event.preventDefault();
      openReportModal();
    }
  }

  function handleEscapeFallback() { /* reserved */ }

  function bindEvents() {
    document.addEventListener('click', handleAction);
    document.addEventListener('change', handleChange);
    document.addEventListener('input', handleInput);
    document.addEventListener('keydown', handleKeyDown);
    global.addEventListener('resize', fitStage);

    document.addEventListener('click', function (event) {
      const target = event.target;
      const clickable = target.closest('button, .btn-menu, label, input, select, .custom-checkbox, .btn-hud, .btn-modal');
      if (clickable && !target.closest('[data-action]')) playSound('button_click');
    }, true);

    document.addEventListener('click', function (event) {
      const tab = event.target.closest('.settings-tab');
      if (tab) switchTab(tab.dataset.tab);
    });

    window.addEventListener('beforeunload', saveSettingsNow);
    window.addEventListener('error', function (event) {
      const message = 'JS error: ' + event.message + ' @ ' + (event.filename || '?') + ':' + (event.lineno || 0);
      state.errors.push(message);
      try { Bridge.log(message); } catch (e) { /* ignore */ }
    });
    window.addEventListener('unhandledrejection', function (event) {
      const reason = event && event.reason ? (event.reason.stack || event.reason.message || String(event.reason)) : 'unknown';
      const message = 'Unhandled rejection: ' + reason;
      state.errors.push(message);
      try { Bridge.log(message); } catch (e) { /* ignore */ }
    });
  }

  // --- self test / preview helpers ----------------------------------------

  function selfTestAssert(results, name, condition, detail) {
    results.push({ name: name, ok: Boolean(condition), detail: condition ? '' : String(detail || '') });
  }

  async function runSelfTest() {
    if (state.selfTestRunning) return { ok: false, message: 'already running' };
    state.selfTestRunning = true;
    try { Bridge.log('self-test: start'); } catch (e) { /* ignore */ }
    const results = [];
    const originalSettings = JSON.parse(JSON.stringify(state.settings));
    const originalProfile = JSON.parse(JSON.stringify(state.profile));

    const test = function (name, fn) {
      try {
        const detail = fn();
        results.push({ name: name, ok: true, detail: detail === undefined ? '' : String(detail) });
      } catch (e) {
        results.push({ name: name, ok: false, detail: (e && e.message ? e.message : String(e)) + '\n' + (e && e.stack ? e.stack : '') });
      }
      try { Bridge.log('self-test: ' + name + ' => ' + (results[results.length - 1].ok ? 'PASS' : 'FAIL')); } catch (e) { /* ignore */ }
    };

    test('toml: items and comments', function () {
      const doc = Core.parseToml('# comment\n[[items]]\nname = "AK-203" # tail\nlevel = 10\n\n[[items]]\nname = "VSS"\nlevel = 11\n');
      if (doc.items.length !== 2) throw new Error('items=' + doc.items.length);
      if (doc.items[0].name !== 'AK-203' || doc.items[0].level !== 10) throw new Error(JSON.stringify(doc.items[0]));
    });

    test('toml: tables, arrays, inline tables, multiline', function () {
      const doc = Core.parseToml('[opponent]\nname = "Boss"\nbuffs = [\n  "A",\n  "B",\n]\navatar = { name = "x", colors = ["#a", "#b"] }\ncause = "Head wound"\n\n[sounds]\nbutton_click = "click.opus"\n');
      if (doc.opponent.name !== 'Boss') throw new Error('name');
      if (doc.opponent.buffs.length !== 2) throw new Error('buffs=' + JSON.stringify(doc.opponent.buffs));
      if (!doc.opponent.avatar || doc.opponent.avatar.colors.length !== 2) throw new Error('inline table');
      if (doc.sounds.button_click !== 'click.opus') throw new Error('sounds');
    });

    function installTestPools() {
      const avatar = Object.keys(state.avatarsByName || {})[0] || '';
      state.standardPools = Core.normalizeStandardPools({
        names: ['TestName'],
        factions: ['Covenant'],
        weapons: [
          { name: 'TestRifle', rarity: 'Редкое', quality: 70, level: 6 },
          { name: 'TestPistol', rarity: 'Новичок', quality: 50, level: 3 }
        ],
        suits: [{ name: 'TestSuit', level: 4 }],
        containers: ['TestContainer'],
        buffs: ['TestBuff1', 'TestBuff2', 'TestBuff3', 'TestBuff4'],
        avatars: [avatar]
      });
      renderCustomOpponentOptions();
    }

    test('database from boot files', function () {
      if (!state.db.reasons.length) throw new Error('reasons empty');
      if (!state.db.taglines.length) throw new Error('taglines empty');
      installTestPools();
    });

    test('opponent generation', function () {
      const rng = Core.makeRng(42);
      const opp = Core.buildOpponent(state.db, {
        rng: rng,
        customOpponents: [],
        standardPools: state.standardPools,
        avatarsByName: state.avatarsByName,
        defaultAvatarUrl: state.defaultAvatarUrl
      });
      if (!opp || !opp.name) throw new Error('no name');
      if (opp.buffs.length !== 4) throw new Error('buffs=' + opp.buffs.length);
      if (opp.suit.level < 0 || opp.suit.level > 15) throw new Error('suit level');
      if (opp.weapon.level < 0 || opp.weapon.level > 15) throw new Error('weapon level');
      if (!opp.cause) throw new Error('cause');
    });

    test('report validation', function () {
      if (Core.validateReport('', false, {}).valid) throw new Error('empty reason accepted');
      if (!Core.validateReport('X', false, {}).valid) throw new Error('reason rejected');
      if (Core.validateReport('X', false, { requireBlock: true }).valid) throw new Error('block not enforced');
      if (!Core.validateReport('X', true, { requireBlock: true }).valid) throw new Error('block rejected');
    });

    test('profile stats', function () {
      const profile = { attempts: [], best: null, completed: 0 };
      Core.recordAttempt(profile, { time: 3.5, success: true, mode: 'm', opponent: 'o', reason: 'r' });
      Core.recordAttempt(profile, { time: 1.25, success: true, mode: 'm', opponent: 'o', reason: 'r' });
      Core.recordAttempt(profile, { time: 0.5, success: false, mode: 'm', opponent: 'o', reason: '' });
      const stats = Core.computeProfileStats(profile);
      if (stats.total !== 3 || stats.completed !== 2) throw new Error(JSON.stringify(stats));
      if (Math.abs(stats.best - 1.25) > 1e-9) throw new Error('best=' + stats.best);
      if (Core.formatStopwatchTime(1234) !== '1:234') throw new Error('format');
    });

    test('settings normalization', function () {
      const settings = Core.normalizeSettings({
        countdown: 99,
        respawnDelay: -5,
        timerPosition: 'nope',
        volumes: { button_click: 5, enemy_spawn: -1 },
        customModes: [{ name: '  ', countdown: 2 }, { name: 'ok', countdown: 3, reasons: ['a', 'a'] }],
        themeColors: { '--color-bg-dark': 'bad' }
      });
      if (settings.countdown !== 10) throw new Error('countdown=' + settings.countdown);
      if (settings.respawnDelay !== 0) throw new Error('respawn=' + settings.respawnDelay);
      if (settings.timerPosition !== 'top_right') throw new Error('timer position');
      if (settings.volumes.button_click !== 1 || settings.volumes.enemy_spawn !== 0) throw new Error('volumes');
      if (settings.customModes.length !== 1) throw new Error('modes=' + settings.customModes.length);
      if (settings.customModes[0].reasons.length !== 1) throw new Error('mode reasons');
      if (settings.themeColors['--color-bg-dark'] !== Core.DEFAULT_THEME_COLORS['--color-bg-dark']) throw new Error('color');
    });

    test('timer position droplist and preview', function () {
      openTrainingSettings();
      const select = $('timer-position-select');
      if (!select || select.options.length !== Core.TIMER_POSITIONS.length) throw new Error('timer positions missing');
      select.value = 'bottom_center';
      select.dispatchEvent(new Event('change', { bubbles: true }));
      if (state.settings.timerPosition !== 'bottom_center') throw new Error('timer position not applied');
      const preview = $('settings-timer-preview');
      if (!preview || !preview.classList.contains('visible')) throw new Error('timer preview is not visible');
      closeTrainingSettings();
      if (preview.classList.contains('visible')) throw new Error('timer preview did not hide after closing');
      switchTab('data');
      const made = $('made-with-nina');
      if (!made || !made.classList.contains('visible')) throw new Error('Made with N.I.N.A. is hidden on Data');
      setTimerPosition('top_right');
    });

    test('menu tagline is independent from training', function () {
      showScreen('menu');
      const before = $('menu-tagline').textContent;
      showScreen('settings');
      showScreen('menu');
      if ($('menu-tagline').textContent !== before) throw new Error('menu tagline changed on navigation');
      if (!state.taglineTimer) throw new Error('tagline rotation stopped');
    });

    test('all data-actions are wired', function () {
      const missing = [];
      $$('[data-action]').forEach(function (node) {
        const action = node.dataset.action;
        if (!ACTIONS[action]) missing.push(action);
      });
      if (missing.length) throw new Error('missing: ' + missing.join(','));
    });

    test('interactive buttons have handlers', function () {
      const missing = [];
      $$('button').forEach(function (button) {
        if (button.classList.contains('settings-tab')) return;
        if (!button.dataset.action) missing.push(button.id || button.textContent.trim());
      });
      if (missing.length) throw new Error('без обработчика: ' + missing.join(', '));
    });

    test('all screens render', function () {
      ['menu', 'settings', 'result', 'countdown'].forEach(function (screen) {
        showScreen(screen);
        if (!$('screen-' + screen).classList.contains('active')) throw new Error('screen ' + screen + ' not active');
      });
      showScreen('settings');
      ['appearance', 'sound', 'standard', 'modes', 'opponents', 'data'].forEach(function (tab) {
        switchTab(tab);
        if (!$('tab-' + tab).classList.contains('active')) throw new Error('tab ' + tab);
      });
    });

    await testAsync(results, 'custom run creation and filtering', async function () {
      const before = state.settings.customModes.length;
      openCreateRun();
      if (!$('modal-create-run').classList.contains('active')) throw new Error('create run modal did not open');
      $('create-run-name').value = 'SelfTest Run';
      $('create-run-countdown').value = '2';
      const checklist = $('create-run-reasons');
      const first = checklist.querySelector('input[type="checkbox"]');
      if (!first) throw new Error('no reasons');
      first.checked = true;
      $('create-run-custom-reason').value = 'SelfTest Custom Reason';
      addCustomRunReason();
      const customReasonBox = checklist && Array.prototype.find.call(
        checklist.querySelectorAll('input[type="checkbox"]'),
        function (box) { return box.value === 'SelfTest Custom Reason'; }
      );
      if (!customReasonBox || !customReasonBox.checked) throw new Error('custom reason was not added to the checklist');
      $$('#modal-create-run [data-action="create-run-confirm"]')[0].click();
      if ($('modal-create-run').classList.contains('active')) throw new Error('create run modal did not close');
      if (state.settings.customModes.length !== before + 1) throw new Error('mode not created');
      const mode = state.settings.customModes[state.settings.customModes.length - 1];
      if (!mode.name || mode.countdown !== 2 || !mode.reasons.length) throw new Error(JSON.stringify(mode));
      if (mode.reasons.indexOf('SelfTest Custom Reason') < 0) throw new Error('custom reason was not saved');
      const reasons = Core.getModeReasons(state.db, mode);
      if (!reasons.length) throw new Error('mode has no reasons');
      await deleteCustomRun(mode.id);
      if (state.settings.customModes.length !== before) throw new Error('mode not deleted');
    });

    test('custom opponent modal opens with loadout editor', function () {
      openCreateOpponent();
      if (!$('modal-create-opponent').classList.contains('active')) throw new Error('create opponent modal did not open');
      const rows = $$('#new-opp-loadouts-list .loadout-row');
      if (!rows.length) throw new Error('loadout editor is empty');
      if (rows[0].querySelectorAll('.loadout-buff').length !== 4) throw new Error('loadout buffs are empty');
      rows[0].querySelector('[data-action="open-custom-item"]').click();
      $('custom-suit-name').value = 'ExclusiveSuit';
      $('custom-suit-quality').value = 'Ветеран';
      $('custom-suit-level').value = '4';
      $('custom-weapon-name').value = 'ExclusiveGun';
      $('custom-weapon-quality').value = 'Легенда';
      $('custom-weapon-level').value = '7';
      $('custom-container-name').value = 'ExclusiveContainer';
      $('custom-container-quality').value = 'Мастер';
      $$('#modal-custom-item [data-action="confirm-custom-item"]')[0].click();
      const customWeapon = rows[0].querySelector('.loadout-weapon');
      if (!customWeapon || customWeapon.value !== 'ExclusiveGun') throw new Error('exclusive weapon was not added');
      if (customWeapon.selectedOptions[0].dataset.quality !== 'Легенда') throw new Error('weapon quality was not stored');
      if (rows[0].querySelector('.loadout-suit').selectedOptions[0].dataset.quality !== 'Ветеран') {
        throw new Error('suit quality was not stored');
      }
      if (state.standardPools.weapons.some(function (weapon) { return weapon.name === 'ExclusiveGun'; })) {
        throw new Error('exclusive weapon leaked into the pool');
      }
      rows[0].querySelector('[data-action="add-loadout-buff"]').click();
      if (rows[0].querySelectorAll('.loadout-buff').length !== 5) throw new Error('extra buff was not added');
      rows[0].querySelectorAll('[data-action="remove-loadout-buff"]')[4].click();
      if (rows[0].querySelectorAll('.loadout-buff').length !== 4) throw new Error('extra buff was not removed');
      $$('#modal-create-opponent [data-action="add-opponent-loadout"]')[0].click();
      if ($$('#new-opp-loadouts-list .loadout-row').length !== 2) throw new Error('loadout was not added');
      $$('#new-opp-loadouts-list .loadout-row')[1].querySelector('.loadout-remove').click();
      if ($$('#new-opp-loadouts-list .loadout-row').length !== 1) throw new Error('loadout was not removed');
      closeModal('modal-create-opponent');
      if ($('modal-create-opponent').classList.contains('active')) throw new Error('create opponent modal did not close');
    });

    await testAsync(results, 'custom opponent form round-trip', async function () {
      if (!Bridge.isNative) return;
      let createdId = '';
      try {
        openCreateOpponent();
        $('new-opp-name').value = 'SelfTest FormOpponent';
        $$('#modal-create-opponent [data-action="add-opponent-loadout"]')[0].click();
        const secondWeapon = $$('#new-opp-loadouts-list .loadout-row')[1].querySelector('.loadout-weapon');
        if (secondWeapon && secondWeapon.options.length > 1) secondWeapon.selectedIndex = 1;
        const mode = $('new-opp-weapon-mode');
        mode.value = 'chance';
        mode.dispatchEvent(new Event('change', { bubbles: true }));
        $$('#modal-create-opponent [data-action="create-opponent"]')[0].click();
        await waitUntil(function () { return !$('modal-create-opponent').classList.contains('active'); }, 8000, 'opponent modal');
        const created = state.customOpponents.find(function (o) { return o.name === 'SelfTest FormOpponent'; });
        if (!created) throw new Error('opponent not added to the list');
        if (!created.loadoutVariants || created.loadoutVariants.length < 2) {
          throw new Error('loadout variants were not saved');
        }
        if (!created.weaponVariants || created.weaponVariants.length < 2) {
          throw new Error('weapon variants were not saved');
        }
        createdId = created.id || created.file;
        const savedChance = state.settings.customOpponentChance;
        state.settings.customOpponentChance = 100;
        const picked = buildRandomOpponent();
        state.settings.customOpponentChance = savedChance;
        if (!picked || !picked.custom) throw new Error('custom opponent was not selected for the fight');
        if (!created.avatarUrl || created.avatarUrl.indexOf('data:image/') !== 0) {
          throw new Error('custom opponent avatar is not embedded in the ZIP');
        }
        openEditOpponent(createdId);
        $('new-opp-name').value = 'SelfTest FormOpponent Edited';
        $$('#modal-create-opponent [data-action="create-opponent"]')[0].click();
        await waitUntil(function () { return !$('modal-create-opponent').classList.contains('active'); }, 8000, 'opponent edit modal');
        const edited = state.customOpponents.find(function (o) { return o.name === 'SelfTest FormOpponent Edited'; });
        if (!edited) throw new Error('opponent edit did not update the list');
        createdId = edited.id || edited.file;
        const beforeCycle = state.opponentLoadoutPreview[createdId] || 0;
        cycleOpponentLoadout(createdId);
        if ((state.opponentLoadoutPreview[createdId] || 0) === beforeCycle) {
          throw new Error('loadout switch did not cycle');
        }
        await deleteCustomOpponent(createdId);
        if (state.customOpponents.some(function (o) { return o.name === 'SelfTest FormOpponent'; })) {
          throw new Error('opponent not deleted');
        }
        createdId = '';
      } finally {
        if (createdId) {
          try { Bridge.deleteCustomOpponent(createdId); } catch (e) { /* ignore */ }
        }
      }
    });

    await testAsync(results, 'theme save and delete', async function () {
      const before = state.settings.savedThemes.length;
      await saveCurrentTheme();
      if (state.settings.savedThemes.length !== before + 1) throw new Error('theme not saved');
      const theme = state.settings.savedThemes[state.settings.savedThemes.length - 1];
      const selector = $('theme-selector');
      selector.value = theme.id;
      await deleteSelectedTheme();
      if (state.settings.savedThemes.length !== before) throw new Error('theme not deleted');
      if (state.settings.activeThemeId !== '__dark') throw new Error('theme not reset');
    });

    test('custom theme color is applied', function () {
      updateThemeColor('--color-line', '#123456');
      if (document.documentElement.style.getPropertyValue('--color-line').trim() !== '#123456') {
        throw new Error('color variable not applied');
      }
      if (state.settings.activeThemeId !== '__custom') throw new Error('theme not switched to custom');
      resetTheme();
      if (document.documentElement.style.getPropertyValue('--color-line').trim() !== Core.DEFAULT_THEME_COLORS['--color-line']) {
        throw new Error('theme reset failed');
      }
    });

    test('sound pack selection persists', function () {
      const selector = $('soundpack-selector');
      const pack = state.soundPacks[0];
      selector.value = pack.id;
      selector.dispatchEvent(new Event('change', { bubbles: true }));
      if (state.settings.activeSoundPackId !== pack.id) throw new Error('sound pack not selected');
    });

    test('standard pools persist and build opponent', function () {
      if (!Bridge.isNative) return;
      switchTab('standard');
      state.standardPools = Core.normalizeStandardPools(null);
      renderStandardSettings();
      setStandardSubtab('names');
      $('pool-name-input').value = 'PoolTestName';
      addPoolItem('names');
      setStandardSubtab('weapons');
      $('pool-weapon-name').value = 'PoolTestRifle';
      $('pool-weapon-rarity').value = 'Мастер';
      $('pool-weapon-level').value = '6';
      addPoolItem('weapons');
      if (!state.standardPools.names.some(function (name) { return name === 'PoolTestName'; })) {
        throw new Error('name pool not saved');
      }
      setStandardSubtab('factions');
      $('pool-faction-input').value = 'PoolFaction';
      addPoolItem('factions');
      setStandardSubtab('suits');
      $('pool-suit-name').value = 'PoolTestSuit';
      $('pool-suit-level').value = '4';
      $('pool-suit-quality').value = 'Ветеран';
      addPoolItem('suits');
      setStandardSubtab('containers');
      $('pool-container-input').value = 'PoolTestContainer';
      $('pool-container-quality').value = 'Сталкер';
      addPoolItem('containers');
      setStandardSubtab('buffs');
      ['PoolBuff1', 'PoolBuff2', 'PoolBuff3', 'PoolBuff4'].forEach(function (name) {
        $('pool-buff-input').value = name;
        $('pool-buff-quality').value = 'Новичок';
        addPoolItem('buffs');
      });
      setStandardSubtab('avatars');
      const avatarSelect = $('pool-avatar-select');
      if (avatarSelect && avatarSelect.options.length) {
        avatarSelect.value = avatarSelect.options[0].value;
        addPoolItem('avatars');
      }
      if (!$('pool-suits-list').children.length || !$('pool-containers-list').children.length) {
        throw new Error('suit/container lists are empty');
      }
      saveStandardPools();
      const picked = Core.buildOpponent(state.db, {
        customOpponents: [],
        standardPools: state.standardPools,
        avatarsByName: state.avatarsByName,
        defaultAvatarUrl: state.defaultAvatarUrl
      });
      if (!picked || picked.name !== 'PoolTestName' || picked.weapon.name !== 'PoolTestRifle') {
        throw new Error('standard pools not applied');
      }
    });

    test('wallpaper grid renders tiles', function () {
      renderWallpaperGrid();
      const tiles = $$('#wallpaper-grid .wallpaper-tile');
      if (tiles.length < 2) throw new Error('wallpaper tiles=' + tiles.length);
      if (!tiles.some(function (tile) { return tile.classList.contains('active'); })) {
        throw new Error('no active wallpaper tile');
      }
    });

    await testAsync(results, 'wallpapers: select, upload and delete', async function () {
      if (!Bridge.isNative) return;
      const first = state.wallpapers[0];
      if (!first) throw new Error('no wallpapers in bootstrap');
      selectWallpaper(first.id);
      if (state.settings.wallpaperMode !== first.id) throw new Error('wallpaper not selected');

      const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
      const binary = atob(png);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
      const file = new File([bytes], 'SelfTest Wallpaper.png', { type: 'image/png' });
      await importWallpaperFile(file);
      const custom = state.wallpapers.find(function (w) { return w.custom && w.name.indexOf('SelfTest Wallpaper') >= 0; });
      if (!custom) throw new Error('uploaded wallpaper not listed');
      if (state.settings.wallpaperMode !== custom.id) throw new Error('uploaded wallpaper not selected');
      await deleteWallpaper(custom.id);
      if (state.wallpapers.some(function (w) { return w.id === custom.id; })) throw new Error('wallpaper not deleted');
      selectWallpaper('random');
      if (state.settings.wallpaperMode !== 'random') throw new Error('random mode not restored');
    });

    await testAsync(results, 'full basic attempt', async function () {
      const oldCountdown = state.settings.countdown;
      state.settings.countdown = 0;
      startTraining('basic');
      if (state.screen !== 'death') throw new Error('screen=' + state.screen);
      if (!state.activeOpponent) throw new Error('no opponent');
      openReportModal();
      const reason = Core.getModeReasons(state.db, { basic: true })[0];
      if (!reason) throw new Error('no reasons');
      $('report-reason-select').value = reason.name;
      updateReportValidation();
      if ($('btn-submit-report').disabled) throw new Error('submit disabled');
      $('btn-submit-report').click();
      if (!$('modal-sent').classList.contains('active')) throw new Error('submit button did not open the sent modal');
      if (!state.reportSent) throw new Error('report not sent');
      closeSentModal();
      const before = state.profile.attempts.length;
      finishAttempt();
      if (state.profile.attempts.length !== before + 1) throw new Error('attempt not recorded');
      if (state.screen !== 'result') throw new Error('screen=' + state.screen);
      if (!$('result-time').textContent) throw new Error('no result time');
      state.settings.countdown = oldCountdown;
      showScreen('menu');
    });

    await testAsync(results, 'give-up attempt is recorded as failure', async function () {
      const oldCountdown = state.settings.countdown;
      state.settings.countdown = 0;
      startTraining('basic');
      if (state.screen !== 'death') throw new Error('screen=' + state.screen);
      state.respawnLeft = 0;
      state.giveUpLeft = 0;
      renderRespawnButton();
      if ($('btn-respawn').disabled) throw new Error('give-up button is disabled');
      const before = state.profile.attempts.length;
      finishAttempt(true);
      if (state.profile.attempts.length !== before + 1) throw new Error('attempt not recorded');
      const last = state.profile.attempts[state.profile.attempts.length - 1];
      if (last.success) throw new Error('give-up marked as success');
      if ($('result-status').textContent.indexOf('не выполнено') < 0) throw new Error('wrong result status');
      state.settings.countdown = oldCountdown;
      showScreen('menu');
    });

    test('theme options', function () {
      const selector = $('theme-selector');
      if (selector && Array.prototype.some.call(selector.options, function (option) { return option.value === '__light'; })) {
        throw new Error('light theme option still exists');
      }
      applySelectedTheme('__dark');
    });

    test('sound wiring', function () {
      if (!state.soundPacks.length) throw new Error('no packs');
      const resolved = resolveSound('button_click');
      if (resolved && !resolved.url) throw new Error('bad sound url');
      if (typeof playSound !== 'function') throw new Error('playSound');
      playSound('button_click');
    });

    await testAsync(results, 'audio files are served', async function () {
      const pack = state.soundPacks.find(function (p) { return p.id === 'Default'; });
      if (!pack || !pack.sounds.button_click) {
        throw new Error('в стандартном паке нет use_button.opus');
      }
      const response = await fetch(pack.sounds.button_click);
      if (!response.ok) throw new Error('HTTP ' + response.status);
      const buffer = await response.arrayBuffer();
      if (buffer.byteLength < 100) throw new Error('файл звука пуст: ' + buffer.byteLength);
    });

    await testAsync(results, 'native custom opponent round-trip', async function () {
      if (!Bridge.isNative) return;
      const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
      const opponent = {
        name: 'SelfTest Opponent',
        faction: 'Frontier',
        suit: { name: 'Ceramic Wanderer', level: 12 },
        weapon: { name: 'HK XM8', level: 9 },
        container: 'Lunchbox Container',
        cause: 'Head wound',
        buffs: ['Energy drink', 'Painkiller', 'Thermal tea', 'Injector']
      };
      const toml = Core.buildOpponentToml(opponent, 'avatar.png');
      const created = Bridge.saveCustomOpponent(JSON.stringify({
        name: opponent.name,
        toml: toml,
        avatarFileName: 'avatar.png',
        avatarBase64: png
      }));
      if (!created || !created.ok) throw new Error((created && created.message) || 'save failed');
      const listing = created.bootstrap && created.bootstrap.customOpponents ? created.bootstrap.customOpponents : [];
      const found = listing.find(function (entry) {
        try { return Core.parseToml(entry.toml).opponent.name === opponent.name; } catch (e) { return false; }
      });
      if (!found) throw new Error('сохранённый противник не найден при сканировании');
      const removed = Bridge.deleteCustomOpponent(found.id);
      if (!removed || !removed.ok) throw new Error((removed && removed.message) || 'delete failed');
      const after = removed.bootstrap && removed.bootstrap.customOpponents ? removed.bootstrap.customOpponents : [];
      const stillThere = after.some(function (entry) {
        try { return Core.parseToml(entry.toml).opponent.name === opponent.name; } catch (e) { return false; }
      });
      if (stillThere) throw new Error('противник не удалился');
    });

    test('bridge round-trip persistence', function () {
      state.settings.respawnDelay = 11;
      saveSettingsNow();
      const boot = Bridge.bootstrap();
      const loaded = Core.normalizeSettings(boot.settings);
      if (loaded.respawnDelay !== 11) throw new Error('respawnDelay=' + loaded.respawnDelay);
      state.settings.respawnDelay = originalSettings.respawnDelay;
      saveSettingsNow();
    });

    state.settings = originalSettings;
    state.profile = originalProfile;
    saveSettingsNow();
    saveProfile();
    showScreen('menu');
    applyTheme();

    const failed = results.filter(function (r) { return !r.ok; });
    const summary = {
      ok: failed.length === 0,
      total: results.length,
      passed: results.length - failed.length,
      failed: failed.length,
      results: results,
      appVersion: Core.APP_VERSION,
      native: Bridge.isNative,
      db: state.db ? {
        weapons: state.db.weapons.length,
        suits: state.db.suits.length,
        reasons: state.db.reasons.length,
        customOpponents: state.customOpponents.length,
        soundPacks: state.soundPacks.length
      } : null,
      settingsFileWritten: true
    };
    state.selfTestRunning = false;
    try {
      Bridge.selfTest(summary);
    } catch (e) {
      console.error('selfTest report failed', e);
    }
    return summary;
  }

  function testAsync(results, name, fn) {
    return new Promise(function (resolve) {
      Promise.resolve().then(fn).then(function () {
        selfTestAssert(results, name, true);
        resolve();
      }).catch(function (error) {
        selfTestAssert(results, name, false, (error && error.message ? error.message : String(error)) + '\n' + (error && error.stack ? error.stack : ''));
        resolve();
      });
    });
  }

  function waitUntil(condition, timeoutMs, label) {
    return new Promise(function (resolve, reject) {
      const started = Date.now();
      const tick = function () {
        try {
          if (condition()) { resolve(); return; }
        } catch (error) {
          reject(error);
          return;
        }
        if (Date.now() - started > timeoutMs) {
          reject(new Error('timeout: ' + (label || 'condition')));
          return;
        }
        setTimeout(tick, 50);
      };
      tick();
    });
  }

  // --- preview helpers for screenshot mode --------------------------------

  function preparePreview() {
    state.activeMode = resolveMode('basic') || {
      id: 'basic', basic: true, name: 'Базовая тренировка', countdown: 3, requireBlock: false, reasons: []
    };
    state.fightStats = {
      damagePercent: 100, damageValue: 214, hits: [6, 4, 2], distance: 6.3,
      plate: [2, 17], contributed: 37, hpPercent: 100, shieldPercent: 60, radarAngle: 38
    };
    state.activeOpponent = {
      name: 'ElGabiGamer',
      faction: 'Covenant',
      suit: { name: 'Worn Centurion', level: 10 },
      weapon: { name: 'FN F2000 Tactical', level: 12 },
      container: 'Hive Container',
      cause: 'Head wound',
      buffs: ['Energy drink', 'Painkiller', 'Thermal tea', 'Injector'],
      avatarUrl: state.defaultAvatarUrl,
      custom: false
    };
    state.reportSent = false;
    state.reason = 'Помощь в прицеливании';
    state.blocked = false;
    state.elapsed = 4237;
    state.respawnLeft = 4;
    state.giveUpLeft = 26;
    if (!state.profile.attempts.length) {
      state.profile = Core.normalizeProfile({
        attempts: [
          { time: 4.237, success: true, mode: 'Базовая тренировка', opponent: 'ElGabiGamer', reason: 'Помощь в прицеливании', date: new Date().toISOString() },
          { time: 6.812, success: true, mode: 'Аим Скороход', opponent: 'Iceknightdm', reason: 'Невозможная реакция', date: new Date().toISOString() },
          { time: 2.004, success: false, mode: 'Базовая тренировка', opponent: 'Lynxium', reason: '', date: new Date().toISOString() },
          { time: 5.461, success: true, mode: 'Базовая тренировка', opponent: 'Inflow#2', reason: 'Подозрительные движения', date: new Date().toISOString() }
        ], best: null, completed: 0
      });
    }
    if (!state.settings.customModes.length) {
      state.settings.customModes = [
        { id: 'preview_1', name: 'Аим Скороход', countdown: 2, requireBlock: true, reasons: ['Помощь в прицеливании', 'Невозможная реакция'] },
        { id: 'preview_2', name: 'Чистый сервер', countdown: 3, requireBlock: false, reasons: ['Подозрительные движения'] }
      ];
    }
    if (state.screen === 'settings') renderSettingsScreen();
    renderLobbyProfile();
    renderModesLists();
  }

  const screens = {
    menu: function () {
      preparePreview();
      showScreen('menu');
      setText('menu-tagline', 'тренировка жалоб на скорость');
    },
    runs: function () { preparePreview(); state.settingsTab = 'modes'; showScreen('settings'); },
    trainingSettings: function () { preparePreview(); showScreen('menu'); openTrainingSettings(); },
    settingsAppearance: function () { preparePreview(); showScreen('settings'); switchTab('appearance'); },
    dialogDemo: function () {
      preparePreview();
      showScreen('settings');
      switchTab('appearance');
      showConfirm('Удалить кастомного противника «SaneLabsEnjoyer»?', 'Удаление противника');
    },
    settingsSound: function () { preparePreview(); showScreen('settings'); switchTab('sound'); },
    settingsStandard: function () { preparePreview(); showScreen('settings'); switchTab('standard'); },
    settingsStandardWeapons: function () { preparePreview(); showScreen('settings'); switchTab('standard'); setStandardSubtab('weapons'); },
    settingsStandardSuits: function () { preparePreview(); showScreen('settings'); switchTab('standard'); setStandardSubtab('suits'); },
    settingsModes: function () { preparePreview(); showScreen('settings'); switchTab('modes'); },
    settingsOpponents: function () { preparePreview(); showScreen('settings'); switchTab('opponents'); },
    settingsData: function () { preparePreview(); showScreen('settings'); switchTab('data'); },
    createRun: function () {
      preparePreview();
      showScreen('settings');
      switchTab('modes');
      openCreateRun();
      const name = $('create-run-name');
      if (name) name.value = 'Аим Скороход';
      const checklist = $('create-run-reasons');
      const boxes = checklist ? $$('input[type="checkbox"]', checklist) : [];
      if (boxes[0]) boxes[0].checked = true;
      if (boxes[3]) boxes[3].checked = true;
    },
    createOpponent: function () {
      preparePreview();
      showScreen('settings');
      switchTab('opponents');
      openCreateOpponent();
      const name = $('new-opp-name');
      if (name) name.value = 'ArchiveBoss';
    },
    customLoadout: function () {
      preparePreview();
      showScreen('settings');
      switchTab('opponents');
      openCreateOpponent();
      const custom = $$('#new-opp-loadouts-list [data-action="open-custom-item"]')[0];
      if (custom) custom.click();
      const addBuff = $$('#modal-custom-item [data-action="add-custom-buff"]')[0];
      if (addBuff) { addBuff.click(); addBuff.click(); }
    },
    countdown: function () {
      preparePreview();
      showScreen('countdown');
      renderCountdown(3);
    },
    death: function () {
      preparePreview();
      renderOpponent();
      showScreen('death');
      setText('hud-timer', '4:237');
      renderRespawnButton();
      updateReportButton();
      const timer = $('hud-timer');
      if (timer) timer.className = 'hud-timer red-text ' + state.settings.timerPosition;
    },
    report: function () {
      preparePreview();
      renderOpponent();
      showScreen('death');
      openReportModal();
      const select = $('report-reason-select');
      if (select && select.options.length > 1) {
        select.selectedIndex = 1;
        updateReportValidation();
      }
      const description = $('report-description');
      if (description) description.value = 'Стреляет строго в голову через стену.';
      setText('char-counter', '211');
    },
    sent: function () {
      preparePreview();
      renderOpponent();
      showScreen('death');
      openReportModal();
      const select = $('report-reason-select');
      if (select && select.options.length > 1) select.selectedIndex = 1;
      updateReportValidation();
      submitReport();
    },
    result: function () {
      preparePreview();
      state.reason = 'Помощь в прицеливании';
      state.reportSent = true;
      renderOpponent();
      renderResult(4237, true, 4.1);
      showScreen('result');
    },
    fight: function () {
      preparePreview();
      renderOpponent();
      showScreen('death');
      buildFightDetails();
      const modal = $('modal-fight');
      if (modal) modal.classList.add('active');
    }
  };

  // --- init ----------------------------------------------------------------

  async function init() {
    detachModals();
    fitStage();
    bindEvents();
    try {
      const payload = Bridge.bootstrap();
      applyBootstrap(payload, { silentWarnings: false });
      state.settingsTab = 'appearance';
      showScreen('menu');
      setRandomTagline();
      startTaglineRotation();
      if (!Bridge.isNative) {
        showToast('Демо-режим браузера. Для полной версии запустите ReportTrainer.exe.', 'info', 8000);
      }
    } catch (error) {
      console.error(error);
      showFatal(error);
    }
    global.__appReady = true;
  }

  function showFatal(error) {
    const box = el('div', 'panel panel-corners');
    box.style.cssText = 'position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);z-index:200;width:640px;padding:24px;background:#161615;border:1px solid #e04351';
    box.appendChild(el('h2', 'red-text', 'Не удалось запустить приложение'));
    box.appendChild(el('p', 'muted font-sm', String(error && error.message ? error.message : error)));
    const detail = el('pre', 'muted font-sm', String(error && error.stack ? error.stack : ''));
    detail.style.cssText = 'white-space:pre-wrap;margin-top:12px;max-height:300px;overflow:auto;user-select:text';
    box.appendChild(detail);
    document.body.appendChild(box);
  }

  global.__app = {
    Core: Core,
    Bridge: Bridge,
    state: state,
    showScreen: showScreen,
    switchTab: switchTab,
    startTraining: startTraining,
    openReportModal: openReportModal,
    submitReport: submitReport,
    closeSentModal: closeSentModal,
    finishAttempt: finishAttempt,
    renderOpponent: renderOpponent,
    preparePreview: preparePreview,
    screens: screens,
    runSelfTest: runSelfTest,
    setTheme: function (themeId) { applySelectedTheme(themeId); },
    openCreateRun: openCreateRun,
    openCreateOpponent: openCreateOpponent,
    actions: ACTIONS,
    applyBootstrap: applyBootstrap
  };
  global.runSelfTest = function () {
    let finished = false;
    const watchdog = setTimeout(function () {
      if (finished) return;
      finished = true;
      try {
        Bridge.selfTest({
          ok: false,
          total: 0,
          passed: 0,
          failed: 1,
          results: [{ name: 'watchdog', ok: false, detail: 'Self-test не завершился за 45 секунд: ' + JSON.stringify(state.errors) }],
          appVersion: Core.APP_VERSION,
          native: Bridge.isNative
        });
      } catch (e) { /* ignore */ }
    }, 45000);
    return Promise.resolve()
      .then(runSelfTest)
      .then(function (summary) {
        finished = true;
        clearTimeout(watchdog);
        return summary;
      })
      .catch(function (error) {
        if (finished) return null;
        finished = true;
        clearTimeout(watchdog);
        const detail = (error && error.stack) ? error.stack : String(error);
        const summary = {
          ok: false,
          total: 1,
          passed: 0,
          failed: 1,
          results: [{ name: 'fatal', ok: false, detail: detail }],
          appVersion: Core.APP_VERSION,
          native: Bridge.isNative
        };
        try { Bridge.log('Self-test fatal: ' + detail); } catch (e) { /* ignore */ }
        try { Bridge.selfTest(summary); } catch (e) { /* ignore */ }
        return summary;
      });
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);

