/* ==========================================================================
   Native bridge — every filesystem/OS action goes through ReportTrainer.exe.
   When the page is opened in a normal browser a demo backend keeps the UI alive.
   ========================================================================== */
(function (global) {
  'use strict';

  const Core = global.RTCore;
  const DEMO_KEY = 'reportTrainerDemoState';

  const DEMO_FILES = {
    weapons: '[[items]]\nname = "FN F2000 Tactical"\nlevel = 12\n\n[[items]]\nname = "AK-203"\nlevel = 10\n\n[[items]]\nname = "HK XM8"\nlevel = 9\n',
    suits: '[[items]]\nname = "Worn Centurion"\nlevel = 10\n\n[[items]]\nname = "Ceramic Wanderer"\nlevel = 12\n',
    containers: '[[items]]\nname = "Hive Container"\n\n[[items]]\nname = "Lunchbox Container"\n',
    names: '[[items]]\nvalue = "Iceknightdm"\n\n[[items]]\nvalue = "Inflow#2"\n\n[[items]]\nvalue = "Lynxium"\n',
    factions: '[[items]]\nname = "Covenant"\n\n[[items]]\nname = "Frontier"\n\n[[items]]\nname = "Mercenaries"\n',
    buffs: '[[items]]\nname = "Energy drink"\n\n[[items]]\nname = "Injector"\n\n[[items]]\nname = "Painkiller"\n\n[[items]]\nname = "Thermal tea"\n',
    avatars: '[[items]]\nname = "Armor"\nimage = "avatar_armor.webp"\n',
    reasons: '[[items]]\nname = "Помощь в прицеливании"\nmode = "all"\n\n[[items]]\nname = "Помощь в обнаружении"\nmode = "all"\n\n[[items]]\nname = "Подозрительные движения"\nmode = "all"\n\n[[items]]\nname = "Автоматическая стрельба"\nmode = "full"\n\n[[items]]\nname = "Невозможная реакция"\nmode = "full"\n',
    taglines: '[[items]]\ntext = "тренировка жалоб на скорость"\n\n[[items]]\ntext = "демо-режим: запустите ReportTrainer.exe"\n'
  };

  function readDemoState() {
    try {
      return JSON.parse(global.localStorage.getItem(DEMO_KEY) || '{}') || {};
    } catch (e) {
      return {};
    }
  }

  function writeDemoState(patch) {
    const next = Object.assign(readDemoState(), patch);
    try {
      global.localStorage.setItem(DEMO_KEY, JSON.stringify(next));
    } catch (e) { /* storage may be unavailable */ }
    return next;
  }

  function demoBootstrap() {
    const saved = readDemoState();
    const base = (typeof location !== 'undefined' ? location.href : '').replace(/[^/]*$/, '');
    const avatarUrl = base + '../assets/avatars/avatar_armor.webp';
    return {
      appVersion: Core.APP_VERSION,
      isNative: false,
      baseDir: 'демо-режим (браузер)',
      userDir: 'демо-режим (localStorage)',
      paths: {},
      files: DEMO_FILES,
      avatars: { 'avatar_armor.webp': avatarUrl },
      defaultAvatarUrl: avatarUrl,
      wallpapers: [{ id: base + '../Wallpapers/default_wallpaper.png', url: base + '../Wallpapers/default_wallpaper.png', name: 'default_wallpaper.png', custom: false }],
      customOpponents: [],
      soundPacks: [{ id: 'Default', name: 'Стандартный пак звуков', toml: 'name = "Стандартный пак звуков"\n', files: {} }],
      settings: saved.settings || null,
      profile: saved.profile || null,
      warnings: ['Демонстрационный режим: данные не сохраняются на диск. Запустите ReportTrainer.exe для полной версии.']
    };
  }

  function makeDemoBridge() {
    const demoSelfTest = () => ({ ok: false, message: 'Self-test доступен только в ReportTrainer.exe' });
    return {
      isNative: false,
      bootstrap: function () { return demoBootstrap(); },
      rescan: function () { return { ok: true, bootstrap: demoBootstrap() }; },
      saveSettings: function (json) {
        writeDemoState({ settings: JSON.parse(json) });
        return JSON.stringify({ ok: true });
      },
      saveProfile: function (json) {
        writeDemoState({ profile: JSON.parse(json) });
        return JSON.stringify({ ok: true });
      },
      importDataZip: function () {
        return JSON.stringify({ ok: false, message: 'Импорт архива доступен только в ReportTrainer.exe' });
      },
      importSoundpack: function () {
        return JSON.stringify({ ok: false, message: 'Импорт звуков доступен только в ReportTrainer.exe' });
      },
      saveWallpaper: function () {
        return JSON.stringify({ ok: false, message: 'Загрузка обоев доступна только в ReportTrainer.exe' });
      },
      deleteWallpaper: function () {
        return JSON.stringify({ ok: false, message: 'Удаление обоев доступно только в ReportTrainer.exe' });
      },
      saveCustomOpponent: function () {
        return JSON.stringify({ ok: false, message: 'Создание противников доступно только в ReportTrainer.exe' });
      },
      saveStandardPools: function () {
        return JSON.stringify({ ok: false, message: 'Сохранение пулов доступно только в ReportTrainer.exe' });
      },
      resetStandardPools: function () {
        return JSON.stringify({ ok: false, message: 'Сброс пулов доступен только в ReportTrainer.exe' });
      },
      deleteCustomOpponent: function () {
        return JSON.stringify({ ok: false, message: 'Удаление противников доступно только в ReportTrainer.exe' });
      },
      deleteSoundpack: function () {
        return JSON.stringify({ ok: false, message: 'Удаление паков доступно только в ReportTrainer.exe' });
      },
      exportSettings: function () {
        return JSON.stringify({ ok: false, message: 'Экспорт доступен только в ReportTrainer.exe' });
      },
      importSettings: function () {
        return JSON.stringify({ ok: false, message: 'Импорт доступен только в ReportTrainer.exe' });
      },
      exportDataArchive: function () {
        return JSON.stringify({ ok: false, message: 'Экспорт доступен только в ReportTrainer.exe' });
      },
      inspectDataArchive: function () {
        return JSON.stringify({ ok: false, message: 'Проверка архива доступна только в ReportTrainer.exe' });
      },
      importDataArchive: function () {
        return JSON.stringify({ ok: false, message: 'Импорт доступен только в ReportTrainer.exe' });
      },
      factoryReset: function () {
        try { global.localStorage.removeItem(DEMO_KEY); } catch (e) { /* ignore */ }
        return JSON.stringify({ ok: true, bootstrap: demoBootstrap() });
      },
      openFolder: function () { return JSON.stringify({ ok: false, message: 'Недоступно в демо-режиме' }); },
      openUrl: function (url) {
        try { global.open(url, '_blank', 'noopener'); return JSON.stringify({ ok: true }); } catch (e) {
          return JSON.stringify({ ok: false, message: String(e && e.message || e) });
        }
      },
      copyText: function (text) {
        if (global.navigator && global.navigator.clipboard) {
          global.navigator.clipboard.writeText(text).catch(function () {});
          return JSON.stringify({ ok: true });
        }
        return JSON.stringify({ ok: false, message: 'Буфер обмена недоступен' });
      },
      exit: function () { return JSON.stringify({ ok: false, message: 'Выход доступен только в ReportTrainer.exe' }); },
      toggleFullscreen: function () { return JSON.stringify({ ok: false, message: 'Полный экран доступен только в ReportTrainer.exe' }); },
      reportSelfTest: function () { return JSON.stringify({ ok: false, message: 'Недоступно' }); },
      log: function (message) { console.info('[native log]', message); return JSON.stringify({ ok: true }); },
      selfTest: demoSelfTest
    };
  }

  let host = null;
  try {
    const sync = global.chrome && global.chrome.webview && global.chrome.webview.hostObjects && global.chrome.webview.hostObjects.sync;
    host = sync && sync.native ? sync.native : null;
  } catch (e) {
    host = null;
  }

  function nativeCall(name) {
    const args = Array.prototype.slice.call(arguments, 1);
    const fn = host[name];
    if (typeof fn !== 'function') throw new Error('Метод моста недоступен: ' + name);
    const raw = fn.apply(host, args);
    if (raw === null || raw === undefined || raw === '') return null;
    if (typeof raw === 'string') return JSON.parse(raw);
    return raw;
  }

  const api = {
    isNative: Boolean(host),
    methodMissing: function (name) { return !host || typeof host[name] !== 'function'; }
  };

  const METHODS = [
    'bootstrap', 'rescan', 'saveSettings', 'saveProfile', 'importDataZip', 'importSoundpack',
    'saveCustomOpponent', 'deleteCustomOpponent', 'deleteSoundpack', 'exportSettings', 'importSettings',
    'factoryReset', 'openFolder', 'openUrl', 'copyText', 'exit', 'reportSelfTest', 'toggleFullscreen', 'log',
    'saveWallpaper', 'deleteWallpaper', 'saveStandardPools', 'resetStandardPools',
    'exportDataArchive', 'inspectDataArchive', 'importDataArchive'
  ];

  const demo = makeDemoBridge();

  METHODS.forEach(function (name) {
    api[name] = function () {
      if (!api.isNative) {
        const fn = demo[name];
        const result = fn ? fn.apply(demo, arguments) : JSON.stringify({ ok: false, message: 'Демо-режим' });
        if (typeof result === 'string') return JSON.parse(result);
        return result;
      }
      try {
        return nativeCall.apply(null, [name].concat(Array.prototype.slice.call(arguments)));
      } catch (err) {
        console.error('Native call failed:', name, err);
        return { ok: false, message: 'Ошибка вызова: ' + (err && err.message ? err.message : String(err)) };
      }
    };
  });

  api.selfTest = function (payload) {
    if (!api.isNative) return Promise.resolve({ ok: false, message: 'Только desktop' });
    return api.reportSelfTest(JSON.stringify(payload || {}));
  };

  api.readFileAsBase64 = function (file) {
    return new Promise(function (resolve, reject) {
      if (!file) { resolve(''); return; }
      const reader = new FileReader();
      reader.onload = function () {
        const result = String(reader.result || '');
        const comma = result.indexOf(',');
        resolve(comma >= 0 ? result.slice(comma + 1) : result);
      };
      reader.onerror = function () { reject(reader.error || new Error('Не удалось прочитать файл')); };
      reader.readAsDataURL(file);
    });
  };

  api.readFileAsText = function (file) {
    return new Promise(function (resolve, reject) {
      if (!file) { resolve(''); return; }
      const reader = new FileReader();
      reader.onload = function () { resolve(String(reader.result || '')); };
      reader.onerror = function () { reject(reader.error || new Error('Не удалось прочитать файл')); };
      reader.readAsText(file, 'utf-8');
    });
  };

  global.RTBridge = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
