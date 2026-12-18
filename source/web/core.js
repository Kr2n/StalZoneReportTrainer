/* ==========================================================================
   StalZone Report Trainer — core logic (no DOM, shared with the test suite)
   Handles TOML catalogs, opponents, modes, scoring and settings validation.
   ========================================================================== */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.RTCore = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const APP_VERSION = '1.0';

  const DEFAULT_THEME_COLORS = {
    '--color-bg-dark': '#090305',
    '--color-panel': '#141413',
    '--color-panel-header': '#282321',
    '--color-button': '#21201f',
    '--color-button-hover': '#363230',
    '--color-text-normal': '#d8d4cd',
    '--color-text-muted': '#857e7a',
    '--color-accent-red': '#e04351',
    '--color-accent-green': '#59ab76',
    '--color-accent-cyan': '#5bb3c7',
    '--color-line': '#3b3634'
  };

  const THEME_KEYS = Object.keys(DEFAULT_THEME_COLORS);
  const TIMER_POSITIONS = [
    'top_left', 'top_center', 'top_right',
    'middle_left', 'middle_right',
    'bottom_left', 'bottom_center', 'bottom_right'
  ];
  const TIMER_POSITION_NAMES = {
    top_left: 'левый верх',
    top_center: 'верх по центру',
    top_right: 'правый верх',
    middle_left: 'слева по центру',
    middle_right: 'справа по центру',
    bottom_left: 'левый низ',
    bottom_center: 'низ по центру',
    bottom_right: 'правый низ'
  };
  const CAUSES = ['Head wound', 'Torso trauma', 'Leg fracture'];
  const QUALITY_ALIASES = {
    'Обычное': 'Отмычка',
    'Необычное': 'Новичок',
    'Редкое': 'Сталкер',
    'Эпическое': 'Ветеран',
    'Легендарное': 'Легенда'
  };
  const QUALITY_CLASSES = {
    'Отмычка': 'quality-otmychka',
    'Новичок': 'quality-novichok',
    'Сталкер': 'quality-stalker',
    'Ветеран': 'quality-veteran',
    'Мастер': 'quality-master',
    'Легенда': 'quality-legend'
  };
  function normalizeQuality(value) {
    const text = asString(value, '').trim();
    const mapped = QUALITY_ALIASES[text] || text;
    return RARITIES.indexOf(mapped) >= 0 ? mapped : RARITIES[0];
  }
  function qualityClass(value) {
    return QUALITY_CLASSES[normalizeQuality(value)] || QUALITY_CLASSES[RARITIES[0]];
  }
  const RARITIES = ['Отмычка', 'Новичок', 'Сталкер', 'Ветеран', 'Мастер', 'Легенда'];
  const CAUSE_NAMES = {
    'Head wound': 'Ранение в голову',
    'Torso trauma': 'Травма торса',
    'Leg fracture': 'Перелом ноги'
  };
  const DISPLAY_NAMES = {
    factions: {
      Covenant: 'Ковенант',
      Frontier: 'Фронтир',
      Mercenaries: 'Наёмники',
      Bandits: 'Бандиты',
      Stalkers: 'Сталкеры'
    },
    suits: {
      'Worn Centurion': 'Потёртый центурион',
      'Mock Apostle': 'Лжеапостол',
      'Budget Seeker': 'Бюджетный искатель',
      'Ceramic Wanderer': 'Керамический странник'
    },
    containers: {
      'Hive Container': 'Контейнер «Улей»',
      'Bear-6 Container': 'Контейнер «Медведь-6»',
      'KZS-5 Container': 'Контейнер КЗС-5',
      'Lunchbox Container': 'Контейнер-ланчбокс'
    },
    buffs: {
      'Energy drink': 'Энергетик',
      'Injector': 'Инъектор',
      'Painkiller': 'Обезболивающее',
      'Radio paste': 'Радиопаста',
      'Thermal tea': 'Термочай'
    }
  };
  const MAX_ATTEMPTS = 200;

  const DEFAULT_SETTINGS = {
    version: 2,
    countdown: 3,
    respawnDelay: 9,
    timerPosition: 'top_right',
    customModes: [],
    themeColors: Object.assign({}, DEFAULT_THEME_COLORS),
    savedThemes: [],
    activeThemeId: '__dark',
    volumes: { button_click: 1, enemy_spawn: 1, report_success: 1 },
    activeSoundPackId: 'Default',
    wallpaperMode: 'random',
    wallpaperFit: 'cover',
    wallpaperBlur: 2,
    wallpaperBrightness: 80,
    uiScale: 100,
    crtEnabled: true,
    useCustomOpponents: true,
    customOpponentChance: 60,
    opponentPriorities: {}
  };

  const DEFAULT_PROFILE = { attempts: [], best: null, completed: 0 };

  // --- helpers -------------------------------------------------------------

  function clamp(value, min, max) {
    const n = Number(value);
    if (!Number.isFinite(n)) return min;
    return Math.min(max, Math.max(min, n));
  }

  function causeName(value) {
    return CAUSE_NAMES[value] || asString(value, '');
  }

  function displayName(category, value) {
    const key = asString(value, '');
    const map = DISPLAY_NAMES[category] || {};
    return map[key] || key;
  }

  /** Russian plural form: pluralRu(3, 'секунда', 'секунды', 'секунд') -> 'секунды'. */
  function pluralRu(count, one, few, many) {
    const n = Math.abs(Math.trunc(Number(count) || 0));
    const mod10 = n % 10;
    const mod100 = n % 100;
    if (mod10 === 1 && mod100 !== 11) return one;
    if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return few;
    return many;
  }

  function asString(value, fallback) {
    if (typeof value === 'string') return value;
    if (value === null || value === undefined) return fallback;
    return String(value);
  }

  function asInt(value, fallback) {
    const n = parseInt(value, 10);
    return Number.isFinite(n) ? n : fallback;
  }

  function pick(list, rng) {
    if (!Array.isArray(list) || list.length === 0) return null;
    return list[Math.floor(rng() * list.length)];
  }

  function createId(prefix) {
    return (prefix || 'id') + '_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 8);
  }

  function makeRng(seed) {
    let a = seed >>> 0;
    return function () {
      a += 0x6D2B79F5;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function sanitizeFileName(name, fallback) {
    const base = asString(name, '').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').trim();
    const cleaned = base.replace(/^\.+/, '').replace(/\.+$/, '').slice(0, 60);
    return cleaned || fallback || 'opponent';
  }

  // --- TOML ----------------------------------------------------------------

  function stripTomlComment(line) {
    let quote = null;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (quote) {
        if (quote === '"' && ch === '\\') { i++; continue; }
        if (ch === quote) quote = null;
      } else if (ch === '"' || ch === "'") {
        quote = ch;
      } else if (ch === '#') {
        return line.slice(0, i);
      }
    }
    return line;
  }

  function splitTopLevel(text, separator) {
    const parts = [];
    let depth = 0;
    let quote = null;
    let start = 0;
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (quote) {
        if (quote === '"' && ch === '\\') { i++; continue; }
        if (ch === quote) quote = null;
        continue;
      }
      if (ch === '"' || ch === "'") { quote = ch; continue; }
      if (ch === '[' || ch === '{') { depth++; continue; }
      if (ch === ']' || ch === '}') { depth--; continue; }
      if (ch === separator && depth === 0) {
        parts.push(text.slice(start, i));
        start = i + 1;
      }
    }
    parts.push(text.slice(start));
    return parts;
  }

  function unquoteKey(key) {
    const k = key.trim();
    if ((k.startsWith('"') && k.endsWith('"')) || (k.startsWith("'") && k.endsWith("'"))) {
      return k.slice(1, -1);
    }
    return k;
  }

  function parseTomlString(raw) {
    const quote = raw[0];
    let out = '';
    for (let i = 1; i < raw.length; i++) {
      const ch = raw[i];
      if (quote === "'") {
        if (ch === "'") return { value: out, end: i };
        out += ch;
        continue;
      }
      if (ch === '"') return { value: out, end: i };
      if (ch === '\\') {
        i++;
        const esc = raw[i];
        if (esc === 'n') out += '\n';
        else if (esc === 't') out += '\t';
        else if (esc === 'r') out += '\r';
        else if (esc === 'b') out += '\b';
        else if (esc === 'f') out += '\f';
        else if (esc === 'u' && /^[0-9a-fA-F]{4}$/.test(raw.slice(i + 1, i + 5))) {
          out += String.fromCharCode(parseInt(raw.slice(i + 1, i + 5), 16));
          i += 4;
        } else if (esc === 'U' && /^[0-9a-fA-F]{8}$/.test(raw.slice(i + 1, i + 9))) {
          out += String.fromCodePoint(parseInt(raw.slice(i + 1, i + 9), 16));
          i += 8;
        } else out += esc;
        continue;
      }
      out += ch;
    }
    return { value: out, end: raw.length - 1 };
  }

  function parseTomlValue(raw) {
    const text = raw.trim();
    if (!text) return '';
    const first = text[0];

    if (first === '"' || first === "'") {
      const parsed = parseTomlString(text);
      return parsed.value;
    }
    if (first === '[') {
      const end = findClosing(text, 0);
      const inner = text.slice(1, end === -1 ? text.length : end);
      return splitTopLevel(inner, ',').map(part => part.trim()).filter(Boolean).map(parseTomlValue);
    }
    if (first === '{') {
      const end = findClosing(text, 0);
      const inner = text.slice(1, end === -1 ? text.length : end);
      const obj = {};
      for (const pair of splitTopLevel(inner, ',')) {
        const eq = findTopLevelEquals(pair);
        if (eq < 0) continue;
        obj[unquoteKey(pair.slice(0, eq))] = parseTomlValue(pair.slice(eq + 1));
      }
      return obj;
    }
    if (text === 'true') return true;
    if (text === 'false') return false;
    if (/^[+-]?\d+$/.test(text)) return parseInt(text, 10);
    if (/^[+-]?(?:\d+\.\d*|\.\d+|\d+)(?:[eE][+-]?\d+)?$/.test(text)) return parseFloat(text);
    return text;
  }

  function findTopLevelEquals(text) {
    let depth = 0;
    let quote = null;
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (quote) {
        if (quote === '"' && ch === '\\') { i++; continue; }
        if (ch === quote) quote = null;
        continue;
      }
      if (ch === '"' || ch === "'") { quote = ch; continue; }
      if (ch === '[' || ch === '{') { depth++; continue; }
      if (ch === ']' || ch === '}') { depth--; continue; }
      if (ch === '=' && depth === 0) return i;
    }
    return -1;
  }

  function findClosing(text, openIndex) {
    const open = text[openIndex];
    const close = open === '[' ? ']' : '}';
    let depth = 0;
    let quote = null;
    for (let i = openIndex; i < text.length; i++) {
      const ch = text[i];
      if (quote) {
        if (quote === '"' && ch === '\\') { i++; continue; }
        if (ch === quote) quote = null;
        continue;
      }
      if (ch === '"' || ch === "'") { quote = ch; continue; }
      if (ch === open) depth++;
      else if (ch === close) {
        depth--;
        if (depth === 0) return i;
      }
    }
    return -1;
  }

  function valueIsIncomplete(raw) {
    let depth = 0;
    let quote = null;
    for (let i = 0; i < raw.length; i++) {
      const ch = raw[i];
      if (quote) {
        if (quote === '"' && ch === '\\') { i++; continue; }
        if (ch === quote) quote = null;
        continue;
      }
      if (ch === '"' || ch === "'") { quote = ch; continue; }
      if (ch === '[' || ch === '{') depth++;
      else if (ch === ']' || ch === '}') depth--;
    }
    return depth > 0 || quote !== null;
  }

  function tablePathKeys(pathText) {
    return splitTopLevel(pathText, '.').map(unquoteKey).filter(Boolean);
  }

  function descendTable(rootObj, keys, createArray) {
    let node = rootObj;
    for (let i = 0; i < keys.length; i++) {
      const key = keys[i];
      const last = i === keys.length - 1;
      if (last && createArray) {
        if (!Array.isArray(node[key])) node[key] = [];
        const entry = {};
        node[key].push(entry);
        return entry;
      }
      if (node[key] === null || typeof node[key] !== 'object' || Array.isArray(node[key])) {
        node[key] = {};
      }
      node = node[key];
    }
    return node;
  }

  /**
   * Parse a TOML document into a plain object.
   * Supports: key/value pairs, strings, numbers, booleans, arrays, inline tables,
   * [tables], [[array-of-tables]], comments and multi-line arrays.
   */
  function parseToml(text) {
    const root = {};
    let current = root;
    const source = asString(text, '').replace(/^\uFEFF/, '');
    const lines = source.split(/\r?\n/);
    let i = 0;

    while (i < lines.length) {
      let line = stripTomlComment(lines[i]).trim();
      i++;
      if (!line) continue;

      if (line.startsWith('[[') && line.endsWith(']]')) {
        current = descendTable(root, tablePathKeys(line.slice(2, -2)), true);
        continue;
      }
      if (line.startsWith('[') && line.endsWith(']')) {
        current = descendTable(root, tablePathKeys(line.slice(1, -1)), false);
        continue;
      }

      const eq = findTopLevelEquals(line);
      if (eq < 0) continue;
      const key = unquoteKey(line.slice(0, eq));
      let rawValue = line.slice(eq + 1).trim();

      while (valueIsIncomplete(rawValue) && i < lines.length) {
        rawValue += ' ' + stripTomlComment(lines[i]).trim();
        i++;
      }

      if (!key) continue;
      current[key] = parseTomlValue(rawValue);
    }
    return root;
  }

  function tomlEscape(value) {
    return asString(value, '')
      .replace(/\\/g, '\\\\')
      .replace(/"/g, '\\"')
      .replace(/\r/g, '\\r')
      .replace(/\n/g, '\\n');
  }

  function buildOpponentToml(opponent, avatarFileName) {
    const opp = opponent || {};
    const suit = opp.suit || {};
    const variants = normalizeWeaponVariants(
      Array.isArray(opp.weaponVariants) && opp.weaponVariants.length ? opp.weaponVariants : [opp.weapon],
      normalizeWeaponVariant(opp.weapon || { name: 'HK XM8' })
    );
    const weapon = variants[0] || normalizeWeaponVariant(opp.weapon || { name: 'HK XM8' });
    const buffs = Array.isArray(opp.buffs) ? opp.buffs.filter(Boolean) : [];
    const fallbackLoadout = {
      suit: { name: suit.name, level: suit.level, quality: suit.quality },
      weapon: weapon,
      container: opp.container,
      containerQuality: opp.containerQuality,
      buffs: buffs,
      buffQualities: opp.buffQualities
    };
    let loadouts = normalizeLoadoutVariants(opp.loadoutVariants, fallbackLoadout);
    if (!Array.isArray(opp.loadoutVariants) && variants.length > 1) {
      loadouts = variants.map(function (variant) {
        return normalizeLoadoutVariant({
          suit: fallbackLoadout.suit,
          weapon: variant,
          container: fallbackLoadout.container,
          containerQuality: fallbackLoadout.containerQuality,
          buffs: fallbackLoadout.buffs,
          buffQualities: fallbackLoadout.buffQualities,
          chance: variant.chance
        }, fallbackLoadout);
      });
    }
    if (!loadouts.length) loadouts = [normalizeLoadoutVariant({}, fallbackLoadout)];
    const first = loadouts[0];
    const lines = [
      '[opponent]',
      'name = "' + tomlEscape(opp.name) + '"',
      'faction = "' + tomlEscape(opp.faction || 'Frontier') + '"',
      'suit = "' + tomlEscape(first.suit.name) + '"',
      'suit_level = ' + asInt(first.suit.level, 0),
      'suit_quality = "' + tomlEscape(first.suit.quality) + '"',
      'weapon = "' + tomlEscape(first.weapon.name) + '"',
      'weapon_level = ' + asInt(first.weapon.level, 0),
      'weapon_rarity = "' + tomlEscape(first.weapon.rarity) + '"',
      'weapon_quality = ' + asInt(first.weapon.quality, 50),
      'weapon_mode = "' + (opp.weaponMode === 'chance' ? 'chance' : 'random') + '"',
      'weapon_variants = ['
    ];
    loadouts.forEach(function (item) {
      lines.push('  { name = "' + tomlEscape(item.weapon.name) + '", level = ' + asInt(item.weapon.level, 0) +
        ', rarity = "' + tomlEscape(item.weapon.rarity) + '", quality = ' + asInt(item.weapon.quality, 50) +
        ', chance = ' + asInt(item.chance, 0) + ' },');
    });
    lines.push(']');
    lines.push('container = "' + tomlEscape(first.container) + '"');
    lines.push('container_quality = "' + tomlEscape(first.containerQuality) + '"');
    lines.push('buffs = [' + first.buffs.map(b => '"' + tomlEscape(b) + '"').join(', ') + ']');
    lines.push('buff_qualities = [' + first.buffQualities.map(q => '"' + tomlEscape(q) + '"').join(', ') + ']');
    lines.push('cause = "' + tomlEscape(opp.cause || 'Head wound') + '"');
    lines.push('loadout_variants = [');
    loadouts.forEach(function (item) {
      lines.push('  { suit = "' + tomlEscape(item.suit.name) + '", suit_level = ' + asInt(item.suit.level, 0) +
        ', suit_quality = "' + tomlEscape(item.suit.quality) + '"' +
        ', weapon = "' + tomlEscape(item.weapon.name) + '", weapon_level = ' + asInt(item.weapon.level, 0) +
        ', weapon_rarity = "' + tomlEscape(item.weapon.rarity) + '", weapon_quality = ' + asInt(item.weapon.quality, 50) +
        ', container = "' + tomlEscape(item.container) + '", container_quality = "' + tomlEscape(item.containerQuality) + '"' +
        ', buffs = [' + item.buffs.map(b => '"' + tomlEscape(b) + '"').join(', ') + ']' +
        ', buff_qualities = [' + item.buffQualities.map(q => '"' + tomlEscape(q) + '"').join(', ') + ']' +
        ', chance = ' + asInt(item.chance, 0) + ' },');
    });
    lines.push(']');
    if (avatarFileName) lines.push('avatar_image = "' + tomlEscape(avatarFileName) + '"');
    return lines.join('\n') + '\n';
  }

  // --- catalogs ------------------------------------------------------------

  const CATALOG_FILES = {
    weapons: 'weapons.toml',
    suits: 'suits.toml',
    containers: 'containers.toml',
    names: 'names.toml',
    factions: 'factions.toml',
    buffs: 'buffs.toml',
    avatars: 'avatars.toml',
    reasons: 'report_reasons.toml',
    taglines: 'mainmenu_text.toml',
    theme: 'theme.toml',
    uiLayout: 'ui_layout.toml'
  };

  function itemsOf(doc) {
    if (!doc) return [];
    if (Array.isArray(doc.items)) return doc.items.filter(it => it && typeof it === 'object');
    return [];
  }

  function buildDatabase(files) {
    const source = files || {};
    const db = {
      weapons: [],
      suits: [],
      containers: [],
      names: [],
      factions: [],
      buffs: [],
      avatars: [],
      reasons: [],
      taglines: [],
      themeOverrides: {},
      warnings: []
    };

    for (const catalog of ['weapons', 'suits', 'containers', 'names', 'factions', 'buffs', 'avatars']) {
      const raw = source[catalog];
      if (!raw) continue;
      const doc = parseToml(raw);
      db[catalog] = itemsOf(doc).filter(item => {
        if (item.name || item.value) return true;
        db.warnings.push('Пропущена запись без имени в ' + CATALOG_FILES[catalog]);
        return false;
      });
    }

    if (source.reasons) {
      db.reasons = itemsOf(parseToml(source.reasons))
        .filter(r => r && r.name)
        .map(r => ({ name: asString(r.name), mode: asString(r.mode, 'all').toLowerCase() }));
    }

    // mainmenu_text.toml wins over the legacy taglines.toml when both exist.
    if (source.taglines) {
      db.taglines = extractTaglines(parseToml(source.taglines));
    } else if (source.taglinesLegacy) {
      db.taglines = extractTaglines(parseToml(source.taglinesLegacy));
    }

    if (source.theme) {
      const themeDoc = parseToml(source.theme);
      db.themeOverrides = themeDoc && typeof themeDoc === 'object' ? themeDoc : {};
    }

    return db;
  }

  function extractTaglines(doc) {
    const list = itemsOf(doc)
      .map(item => asString(item.text || item.value || item.name, '').trim())
      .filter(Boolean);
    return list;
  }

  function getTaglineTexts(db) {
    const list = (db && db.taglines) || [];
    return list.length ? list : ['тренировка жалоб на скорость'];
  }

  // --- reasons & modes -----------------------------------------------------

  function getModeReasons(db, mode) {
    const all = (db && db.reasons) || [];
    if (!mode || mode.basic) {
      const standard = all.filter(r => r.mode === 'all' || r.mode === 'standard');
      return standard.length ? standard : all.slice();
    }
    const allowed = Array.isArray(mode.reasons) ? mode.reasons : [];
    if (!allowed.length) return all.slice();
    const allowedSet = new Set(allowed.map(name => name.toLowerCase()));
    const matched = all.filter(r => allowedSet.has(String(r.name).toLowerCase()));
    // A custom mode may reference reasons missing from the current catalog.
    return matched.length ? matched : all.slice();
  }

  function createMode(input, existingModes) {
    const name = asString(input && input.name, '').trim();
    const countdown = clamp(asInt(input && input.countdown, 3), 1, 10);
    const reasons = Array.isArray(input && input.reasons)
      ? input.reasons.map(r => asString(r, '').trim()).filter(Boolean)
      : [];
    const id = input && input.id ? asString(input.id) : createId('mode');
    const taken = new Set((existingModes || []).map(m => m.id));
    return {
      id: taken.has(id) ? createId('mode') : id,
      name: name.slice(0, 40),
      countdown: countdown,
      requireBlock: Boolean(input && input.requireBlock),
      reasons: Array.from(new Set(reasons)).slice(0, 24)
    };
  }

  function normalizeMode(mode) {
    if (!mode || typeof mode !== 'object') return null;
    const name = asString(mode.name, '').trim();
    if (!name) return null;
    const reasons = Array.isArray(mode.reasons)
      ? Array.from(new Set(mode.reasons.map(r => asString(r, '').trim()).filter(Boolean)))
      : [];
    return {
      id: asString(mode.id, createId('mode')),
      name: name.slice(0, 40),
      countdown: clamp(asInt(mode.countdown, 3), 1, 10),
      requireBlock: Boolean(mode.requireBlock),
      reasons: reasons
    };
  }

  function normalizeModes(modes) {
    const list = Array.isArray(modes) ? modes : [];
    const out = [];
    const ids = new Set();
    for (const raw of list) {
      const mode = normalizeMode(raw);
      if (!mode) continue;
      if (ids.has(mode.id)) mode.id = createId('mode');
      ids.add(mode.id);
      out.push(mode);
    }
    return out;
  }

  // --- settings & profile --------------------------------------------------

  function sanitizeColor(value, fallback) {
    return /^#[0-9a-fA-F]{6}$/.test(asString(value, '')) ? asString(value).toLowerCase() : fallback;
  }

  function normalizeThemeColors(colors) {
    const out = {};
    for (const key of THEME_KEYS) {
      out[key] = sanitizeColor(colors && colors[key], DEFAULT_THEME_COLORS[key]);
    }
    return out;
  }

  function normalizeVolumes(volumes) {
    const src = volumes || {};
    return {
      button_click: clamp(src.button_click, 0, 1),
      enemy_spawn: clamp(src.enemy_spawn, 0, 1),
      report_success: clamp(src.report_success, 0, 1)
    };
  }

  function normalizeWeaponVariant(raw, fallbackName) {
    const src = raw && typeof raw === 'object' ? raw : {};
    return {
      name: asString(src.name, fallbackName || '').trim(),
      level: clamp(asInt(src.level, 9), 0, 15),
      rarity: normalizeQuality(src.rarity),
      quality: clamp(asInt(src.quality, 50), 0, 100),
      chance: clamp(asInt(src.chance, 0), 0, 100)
    };
  }

  function normalizeWeaponVariants(raw, fallback) {
    const out = [];
    const seen = new Set();
    for (const item of Array.isArray(raw) ? raw : []) {
      const variant = normalizeWeaponVariant(item);
      if (!variant.name || seen.has(variant.name)) continue;
      seen.add(variant.name);
      out.push(variant);
      if (out.length === 12) break;
    }
    if (!out.length && fallback && fallback.name) {
      out.push(normalizeWeaponVariant(fallback));
    }
    return out;
  }

  function normalizeLoadoutBuffs(raw) {
    const out = [];
    const seen = new Set();
    for (const value of Array.isArray(raw) ? raw : []) {
      const name = asString(value && typeof value === 'object' ? value.name : value, '').trim();
      if (!name || seen.has(name)) continue;
      seen.add(name);
      out.push(name);
      if (out.length === 24) break;
    }
    return out;
  }

  function normalizeLoadoutVariant(raw, fallback) {
    const src = raw && typeof raw === 'object' ? raw : {};
    const fb = fallback && typeof fallback === 'object' ? fallback : {};
    const suitRaw = src.suit && typeof src.suit === 'object' ? src.suit : { name: src.suit };
    const suit = suitRaw.name || fb.suit && fb.suit.name || '';
    const suitLevel = suitRaw.level !== undefined
      ? suitRaw.level
      : (src.suit_level !== undefined ? src.suit_level : (fb.suit && fb.suit.level));
    const suitQuality = suitRaw.quality !== undefined
      ? suitRaw.quality
      : (src.suit_quality !== undefined ? src.suit_quality : (fb.suit && fb.suit.quality));
    const weaponRaw = src.weapon && typeof src.weapon === 'object' ? src.weapon : {
      name: src.weapon,
      level: src.weapon_level,
      rarity: src.weapon_rarity,
      quality: src.weapon_quality
    };
    const fallbackWeapon = fb.weapon && typeof fb.weapon === 'object' ? fb.weapon : {};
    const weapon = normalizeWeaponVariant({
      name: weaponRaw.name !== undefined ? weaponRaw.name : fallbackWeapon.name,
      level: weaponRaw.level !== undefined ? weaponRaw.level : fallbackWeapon.level,
      rarity: weaponRaw.rarity !== undefined ? weaponRaw.rarity : fallbackWeapon.rarity,
      quality: weaponRaw.quality !== undefined ? weaponRaw.quality : fallbackWeapon.quality
    }, fallbackWeapon.name);
    const containerRaw = src.container && typeof src.container === 'object' ? src.container : null;
    const container = asString(containerRaw ? containerRaw.name : src.container, fb.container || '');
    const containerQuality = containerRaw && containerRaw.quality !== undefined
      ? containerRaw.quality
      : (src.container_quality !== undefined
        ? src.container_quality
        : (src.containerQuality !== undefined ? src.containerQuality : fb.containerQuality));
    const rawBuffs = src.buffs !== undefined ? src.buffs : (fb.buffs || []);
    const buffs = normalizeLoadoutBuffs(rawBuffs);
    const buffQualities = [];
    for (let i = 0; i < buffs.length; i++) {
      let quality = '';
      if (Array.isArray(rawBuffs) && rawBuffs[i] && typeof rawBuffs[i] === 'object') quality = rawBuffs[i].quality;
      if (!quality && Array.isArray(src.buff_qualities)) quality = src.buff_qualities[i];
      if (!quality && Array.isArray(src.buffQualities)) quality = src.buffQualities[i];
      if (!quality && fb.buffQualities) quality = fb.buffQualities[i];
      buffQualities.push(normalizeQuality(quality));
    }
    return {
      suit: {
        name: asString(suit, '').trim(),
        level: clamp(asInt(suitLevel, 0), 0, 15),
        quality: normalizeQuality(suitQuality)
      },
      weapon: weapon,
      container: asString(container, '').trim(),
      containerQuality: normalizeQuality(containerQuality),
      buffs: buffs,
      buffQualities: buffQualities,
      chance: clamp(asInt(src.chance, 0), 0, 100)
    };
  }

  function normalizeLoadoutVariants(raw, fallback) {
    const out = [];
    const seen = new Set();
    for (const item of Array.isArray(raw) ? raw : []) {
      const variant = normalizeLoadoutVariant(item, fallback);
      const key = [
        variant.suit.name, variant.suit.level, variant.suit.quality, variant.weapon.name,
        variant.weapon.level, variant.weapon.rarity, variant.container, variant.containerQuality,
        variant.buffs.join('|'), variant.buffQualities.join('|')
      ].join('::');
      if (!variant.weapon.name || seen.has(key)) continue;
      seen.add(key);
      out.push(variant);
      if (out.length === 12) break;
    }
    if (!out.length && fallback) {
      const variant = normalizeLoadoutVariant({}, fallback);
      if (variant.weapon.name) out.push(variant);
    }
    return out;
  }

  function chooseLoadoutVariant(loadouts, mode, rng) {
    const random = typeof rng === 'function' ? rng : Math.random;
    const list = Array.isArray(loadouts) ? loadouts.filter(Boolean) : [];
    if (!list.length) return null;
    if (mode !== 'chance') return list[Math.floor(random() * list.length)];
    const total = list.reduce(function (sum, item) { return sum + clamp(asInt(item.chance, 0), 0, 100); }, 0);
    if (total <= 0) return list[Math.floor(random() * list.length)];
    let roll = random() * total;
    for (const item of list) {
      roll -= clamp(asInt(item.chance, 0), 0, 100);
      if (roll < 0) return item;
    }
    return list[list.length - 1];
  }

  function normalizeOpponentPriorities(raw) {
    const out = {};
    if (!raw || typeof raw !== 'object') return out;
    for (const key of Object.keys(raw)) {
      const id = asString(key, '').trim();
      if (!id) continue;
      out[id] = clamp(asInt(raw[key], 1), 1, 100);
    }
    return out;
  }

  function formatUpgrade(level) {
    const value = clamp(asInt(level, 0), 0, 15);
    return value > 0 ? '+' + value : '';
  }

  function normalizePoolStrings(raw) {
    const out = [];
    const seen = new Set();
    for (const value of Array.isArray(raw) ? raw : []) {
      const text = asString(value, '').trim();
      if (!text || seen.has(text)) continue;
      seen.add(text);
      out.push(text);
      if (out.length === 200) break;
    }
    return out;
  }

  function normalizePoolItems(raw) {
    const out = [];
    const seen = new Set();
    for (const value of Array.isArray(raw) ? raw : []) {
      const item = value && typeof value === 'object' ? value : { name: value };
      const name = asString(item.name, '').trim();
      if (!name || seen.has(name)) continue;
      seen.add(name);
      out.push({ name: name, quality: normalizeQuality(item.quality || item.rarity) });
      if (out.length === 200) break;
    }
    return out;
  }

  function normalizeStandardPools(raw) {
    const src = raw && typeof raw === 'object' ? raw : {};
    const weapons = [];
    const suits = [];
    const seenWeapons = new Set();
    const seenSuits = new Set();
    for (const item of Array.isArray(src.weapons) ? src.weapons : []) {
      const weapon = normalizeWeaponVariant(item);
      if (!weapon.name || seenWeapons.has(weapon.name)) continue;
      seenWeapons.add(weapon.name);
      weapons.push(weapon);
    }
    for (const item of Array.isArray(src.suits) ? src.suits : []) {
      const suit = item && typeof item === 'object' ? item : { name: item };
      const name = asString(suit.name, '').trim();
      if (!name || seenSuits.has(name)) continue;
      seenSuits.add(name);
      suits.push({
        name: name,
        level: clamp(asInt(suit.level, 0), 0, 15),
        quality: normalizeQuality(suit.quality || suit.rarity)
      });
    }
    return {
      names: normalizePoolStrings(src.names),
      factions: normalizePoolStrings(src.factions),
      weapons: weapons,
      suits: suits,
      containers: normalizePoolItems(src.containers),
      buffs: normalizePoolItems(src.buffs),
      avatars: normalizePoolStrings(src.avatars)
    };
  }

  function parseStandardPools(text) {
    if (!text || !asString(text, '').trim()) return normalizeStandardPools(null);
    try {
      const doc = parseToml(text);
      return normalizeStandardPools(doc);
    } catch (e) {
      return normalizeStandardPools(null);
    }
  }

  function buildStandardPoolsToml(pools) {
    const value = normalizeStandardPools(pools);
    const lines = [];
    const writeArray = function (key, values) {
      lines.push(key + ' = [' + values.map(function (item) { return '"' + tomlEscape(item) + '"'; }).join(', ') + ']');
    };
    writeArray('names', value.names);
    writeArray('factions', value.factions);
    lines.push('containers = [');
    value.containers.forEach(function (item) {
      lines.push('  { name = "' + tomlEscape(item.name) + '", quality = "' + tomlEscape(item.quality) + '" },');
    });
    lines.push(']');
    lines.push('buffs = [');
    value.buffs.forEach(function (item) {
      lines.push('  { name = "' + tomlEscape(item.name) + '", quality = "' + tomlEscape(item.quality) + '" },');
    });
    lines.push(']');
    writeArray('avatars', value.avatars);
    value.weapons.forEach(function (weapon) {
      lines.push('');
      lines.push('[[weapons]]');
      lines.push('name = "' + tomlEscape(weapon.name) + '"');
      lines.push('level = ' + asInt(weapon.level, 0));
      lines.push('rarity = "' + tomlEscape(weapon.rarity) + '"');
      lines.push('quality = ' + asInt(weapon.quality, 50));
    });
    value.suits.forEach(function (suit) {
      lines.push('');
      lines.push('[[suits]]');
      lines.push('name = "' + tomlEscape(suit.name) + '"');
      lines.push('level = ' + asInt(suit.level, 0));
      lines.push('quality = "' + tomlEscape(suit.quality) + '"');
    });
    return lines.join('\n') + '\n';
  }

  function normalizeSettings(raw) {
    const src = raw && typeof raw === 'object' ? raw : {};
    const settings = {
      version: 2,
      countdown: clamp(asInt(src.countdown, 3), 1, 10),
      respawnDelay: clamp(asInt(src.respawnDelay, 9), 0, 60),
      timerPosition: TIMER_POSITIONS.indexOf(src.timerPosition) >= 0 ? src.timerPosition : 'top_right',
      customModes: normalizeModes(src.customModes),
      themeColors: normalizeThemeColors(src.themeColors),
      savedThemes: [],
      activeThemeId: asString(src.activeThemeId, '__dark'),
      volumes: normalizeVolumes(src.volumes),
      activeSoundPackId: asString(src.activeSoundPackId, 'Default'),
      wallpaperMode: asString(src.wallpaperMode, 'random'),
      wallpaperFit: src.wallpaperFit === 'contain' ? 'contain' : 'cover',
      wallpaperBlur: clamp(asInt(src.wallpaperBlur, 2), 0, 20),
      wallpaperBrightness: clamp(asInt(src.wallpaperBrightness, 80), 30, 150),
      uiScale: clamp(asInt(src.uiScale, 100), 70, 100),
      crtEnabled: src.crtEnabled !== false,
      useCustomOpponents: src.useCustomOpponents !== false,
      customOpponentChance: clamp(asInt(src.customOpponentChance, 60), 0, 100),
      opponentPriorities: normalizeOpponentPriorities(src.opponentPriorities)
    };
    if (settings.activeSoundPackId === '__default') settings.activeSoundPackId = 'Default';

    const saved = Array.isArray(src.savedThemes) ? src.savedThemes : [];
    const seen = new Set();
    for (const theme of saved) {
      if (!theme || typeof theme !== 'object') continue;
      const name = asString(theme.name, '').trim();
      if (!name) continue;
      let id = asString(theme.id, createId('theme'));
      if (seen.has(id)) id = createId('theme');
      seen.add(id);
      settings.savedThemes.push({ id: id, name: name.slice(0, 40), colors: normalizeThemeColors(theme.colors) });
    }
    if (settings.activeThemeId === '__light') settings.activeThemeId = '__dark';
    if (settings.activeThemeId !== '__dark' && settings.activeThemeId !== '__custom') {
      if (!settings.savedThemes.some(t => t.id === settings.activeThemeId)) {
        settings.activeThemeId = '__dark';
      }
    }
    return settings;
  }

  function normalizeAttempt(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const time = Number(raw.time);
    if (!Number.isFinite(time) || time < 0 || time > 3600) return null;
    return {
      time: Math.round(time * 1000) / 1000,
      success: Boolean(raw.success),
      mode: asString(raw.mode, 'Базовая тренировка').slice(0, 80),
      opponent: asString(raw.opponent, '—').slice(0, 80),
      reason: asString(raw.reason, '').slice(0, 120),
      date: asString(raw.date, '')
    };
  }

  function normalizeProfile(raw) {
    const src = raw && typeof raw === 'object' ? raw : {};
    const attempts = [];
    for (const item of Array.isArray(src.attempts) ? src.attempts : []) {
      const attempt = normalizeAttempt(item);
      if (attempt) attempts.push(attempt);
    }
    const trimmed = attempts.slice(-MAX_ATTEMPTS);
    const successTimes = trimmed.filter(a => a.success).map(a => a.time);
    return {
      attempts: trimmed,
      best: successTimes.length ? Math.min.apply(null, successTimes) : null,
      completed: successTimes.length
    };
  }

  function computeProfileStats(profile) {
    const attempts = (profile && profile.attempts) || [];
    const successful = attempts.filter(a => a.success);
    const total = attempts.length;
    const best = successful.length ? Math.min.apply(null, successful.map(a => a.time)) : null;
    const average = successful.length
      ? successful.reduce((sum, a) => sum + a.time, 0) / successful.length
      : null;
    return { total: total, completed: successful.length, best: best, average: average };
  }

  function recordAttempt(profile, attempt) {
    const normalized = normalizeAttempt(attempt);
    if (!normalized) return profile;
    profile.attempts.push(normalized);
    if (profile.attempts.length > MAX_ATTEMPTS) {
      profile.attempts = profile.attempts.slice(-MAX_ATTEMPTS);
    }
    const stats = computeProfileStats(profile);
    profile.best = stats.best;
    profile.completed = stats.completed;
    return profile;
  }

  // --- opponents -----------------------------------------------------------

  function opponentFromCustom(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const name = asString(raw.name, '').trim();
    if (!name) return null;
    const buffs = Array.isArray(raw.buffs) ? raw.buffs.map(b => asString(b, '').trim()).filter(Boolean) : [];
    const legacyWeapon = normalizeWeaponVariant({
      name: (raw.weapon && raw.weapon.name) || 'HK XM8',
      level: raw.weapon && raw.weapon.level,
      rarity: raw.weapon_rarity,
      quality: raw.weapon_quality
    });
    const variants = normalizeWeaponVariants(raw.weapon_variants, legacyWeapon);
    const fallbackSuit = {
      name: asString(raw.suit && raw.suit.name, 'Ceramic Wanderer'),
      level: clamp(asInt(raw.suit && raw.suit.level, 0), 0, 15),
      quality: normalizeQuality(raw.suit && raw.suit.quality || raw.suit_quality)
    };
    const fallbackContainer = asString(raw.container, 'Lunchbox Container');
    const fallbackContainerQuality = normalizeQuality(raw.container_quality);
    const fallbackBuffs = padBuffs(buffs);
    const fallbackBuffQualities = Array.isArray(raw.buff_qualities)
      ? raw.buff_qualities.map(normalizeQuality)
      : fallbackBuffs.map(function () { return 'Отмычка'; });
    const loadoutFallback = {
      suit: fallbackSuit,
      weapon: variants[0],
      container: fallbackContainer,
      containerQuality: fallbackContainerQuality,
      buffs: fallbackBuffs,
      buffQualities: fallbackBuffQualities
    };
    let loadouts = Array.isArray(raw.loadout_variants) && raw.loadout_variants.length
      ? normalizeLoadoutVariants(raw.loadout_variants, loadoutFallback)
      : [];
    if (!loadouts.length) {
      loadouts = variants.map(function (weapon) {
        return normalizeLoadoutVariant({
          suit: fallbackSuit,
          weapon: weapon,
          container: fallbackContainer,
          buffs: fallbackBuffs,
          chance: weapon.chance
        }, loadoutFallback);
      });
    }
    if (!loadouts.length) {
      loadouts = [normalizeLoadoutVariant({}, loadoutFallback)];
    }
    const first = loadouts[0];
    return {
      id: asString(raw.id, ''),
      name: name,
      faction: asString(raw.faction, 'Frontier'),
      suit: first.suit,
      weapon: first.weapon,
      weaponVariants: loadouts.map(function (item) { return item.weapon; }),
      weaponMode: raw.weapon_mode === 'chance' ? 'chance' : 'random',
      loadoutVariants: loadouts,
      container: first.container,
      containerQuality: first.containerQuality,
      cause: CAUSES.indexOf(raw.cause) >= 0 ? raw.cause : CAUSES[0],
      buffs: first.buffs,
      buffQualities: first.buffQualities,
      avatarUrl: asString(raw.avatarUrl, ''),
      custom: true,
      userCustom: raw.userCustom === true
    };
  }

  function padBuffs(buffs) {
    return normalizeLoadoutBuffs(buffs);
  }

  function resolveAvatarUrl(imagePath, avatarsByName, defaultUrl) {
    const fallback = defaultUrl || '';
    const name = asString(imagePath, '').replace(/\\/g, '/').split('/').pop();
    if (!name) return fallback;
    const map = avatarsByName || {};
    const exact = map[name] || map[name.toLowerCase()];
    if (exact) return exact;
    const dot = name.lastIndexOf('.');
    const stem = dot > 0 ? name.slice(0, dot) : name;
    for (const ext of ['.png', '.jpg', '.jpeg', '.webp', '.gif', '.avif', '.bmp', '.webm', '.mp4', '.m4v', '.ogv']) {
      const candidate = map[stem + ext] || map[(stem + ext).toLowerCase()];
      if (candidate) return candidate;
    }
    return fallback;
  }

  function findCatalogItem(list, name) {
    const wanted = asString(name, '').trim().toLowerCase();
    if (!wanted || !Array.isArray(list)) return null;
    return list.find(function (item) {
      return asString(item && item.name, '').trim().toLowerCase() === wanted;
    }) || null;
  }

  function chooseWeaponVariant(variants, mode, rng) {
    const list = Array.isArray(variants) ? variants.filter(function (item) { return item && item.name; }) : [];
    if (!list.length) return null;
    const random = typeof rng === 'function' ? rng : Math.random;
    if (mode === 'chance') {
      const total = list.reduce(function (sum, item) {
        return sum + clamp(asInt(item.chance, 0), 0, 100);
      }, 0);
      if (total > 0) {
        let roll = random() * total;
        for (const item of list) {
          roll -= clamp(asInt(item.chance, 0), 0, 100);
          if (roll < 0) return item;
        }
        return list[list.length - 1];
      }
    }
    return list[Math.floor(random() * list.length)];
  }

  /**
   * Build a random opponent from the catalogs.
   * Custom opponents are used whenever available and enabled; otherwise the
   * standard pools fill in the selected values, with random values for the rest.
   * @param {object} db catalog database (see buildDatabase)
   * @param {{rng?: Function, customOpponents?: Array, useCustomOpponents?: boolean,
   *          customChance?: number, opponentPriorities?: object,
   *          avatarsByName?: object, defaultAvatarUrl?: string}} options
   */
  function buildOpponent(db, options) {
    const opts = options || {};
    const rng = typeof opts.rng === 'function' ? opts.rng : Math.random;
    const custom = Array.isArray(opts.customOpponents) ? opts.customOpponents : [];
    const defaultAvatar = opts.defaultAvatarUrl || '';
    const useCustom = opts.useCustomOpponents !== false;
    const customChance = clamp(asInt(opts.customChance, 100), 0, 100);
    const poolsProvided = opts.standardPools !== undefined;
    const pools = normalizeStandardPools(opts.standardPools);
    const standardReady = !poolsProvided || (
      pools.names.length > 0 &&
      pools.factions.length > 0 &&
      pools.weapons.length > 0 &&
      pools.suits.length > 0 &&
      pools.containers.length > 0 &&
      pools.buffs.length > 0
    );

    if (custom.length && useCustom &&
        (!standardReady || (customChance > 0 && rng() * 100 < customChance))) {
      const userPool = custom.filter(function (item) { return item && item.userCustom === true; });
      const pool = userPool.length ? userPool : custom;
      const priorities = opts.opponentPriorities && typeof opts.opponentPriorities === 'object'
        ? opts.opponentPriorities
        : {};
      const weighted = pool.map(function (item) {
        return { item: item, weight: clamp(asInt(priorities[item.id], 1), 1, 100) };
      });
      const totalWeight = weighted.reduce(function (sum, entry) { return sum + entry.weight; }, 0);
      let roll = rng() * totalWeight;
      let chosen = weighted[0].item;
      for (const entry of weighted) {
        roll -= entry.weight;
        if (roll < 0) { chosen = entry.item; break; }
      }
      const normalized = opponentFromCustom(chosen);
      if (normalized) {
        if (!normalized.avatarUrl) normalized.avatarUrl = defaultAvatar;
        const loadout = chooseLoadoutVariant(normalized.loadoutVariants, normalized.weaponMode, rng);
        if (loadout) {
          normalized.suit = loadout.suit;
          normalized.weapon = loadout.weapon;
          normalized.container = loadout.container;
          normalized.buffs = loadout.buffs;
        }
        return normalized;
      }
    }

    if (!standardReady) return null;

    const source = db || {};
    const poolPick = function (items) {
      return items.length ? items[Math.floor(rng() * items.length)] : null;
    };

    const poolSuit = poolPick(pools.suits);
    const pickedSuit = poolSuit
      ? { name: poolSuit.name, level: poolSuit.level, quality: poolSuit.quality }
      : (pick(source.suits, rng) || { name: 'Worn Centurion', level: 10, quality: 'Отмычка' });
    const poolWeapon = poolPick(pools.weapons);
    const pickedWeapon = poolWeapon
      ? poolWeapon
      : (pick(source.weapons, rng) || { name: 'FN F2000 Tactical', level: 12 });
    const poolContainer = poolPick(pools.containers);
    const container = poolContainer
      ? { name: poolContainer.name, quality: poolContainer.quality }
      : (pick(source.containers, rng) || { name: 'Hive Container', quality: 'Отмычка' });
    const nameObj = pick(source.names, rng) || { value: 'NoisyWitness' };
    const factionObj = pick(source.factions, rng) || { name: 'Frontier' };
    const cause = pick(CAUSES, rng);

    const available = (source.buffs || []).map(function (b) { return asString(b.name, ''); }).filter(Boolean);
    const poolBuffs = pools.buffs.filter(Boolean);
    const buffs = [];
    const buffQualities = [];
    for (const value of poolBuffs) {
      const name = asString(value.name, '').trim();
      if (name && buffs.indexOf(name) < 0 && buffs.length < 4) {
        buffs.push(name);
        buffQualities.push(value.quality);
      }
    }
    for (let i = buffs.length; i < 4; i++) {
      if (poolBuffs.length) {
        const value = poolBuffs[i % poolBuffs.length];
        buffs.push(value.name);
        buffQualities.push(value.quality);
      } else {
        const pool = available.filter(function (name) { return buffs.indexOf(name) < 0; });
        if (pool.length) {
          buffs.push(pool[Math.floor(rng() * pool.length)]);
          buffQualities.push('Отмычка');
        } else {
          buffs.push('Injector');
          buffQualities.push('Отмычка');
        }
      }
    }

    const avatarEntries = source.avatars || [];
    const poolAvatar = poolPick(pools.avatars);
    let avatarUrl = '';
    if (poolAvatar) {
      avatarUrl = resolveAvatarUrl(poolAvatar, opts.avatarsByName, defaultAvatar);
    } else {
      const avatarEntry = pick(avatarEntries, rng);
      avatarUrl = avatarEntry
        ? resolveAvatarUrl(avatarEntry.image || avatarEntry.file || '', opts.avatarsByName, defaultAvatar)
        : defaultAvatar;
    }

    const poolName = poolPick(pools.names);
    const poolFaction = poolPick(pools.factions);
    return {
      id: '',
      name: poolName || asString((nameObj.value || nameObj.name), 'NoisyWitness'),
      faction: poolFaction || asString(factionObj.name, 'Frontier'),
      suit: {
        name: asString(pickedSuit.name, 'Worn Centurion'),
        level: poolSuit ? clamp(asInt(poolSuit.level, 0), 0, 15) : clamp(asInt(pickedSuit.level, 0), 0, 15),
        quality: normalizeQuality(pickedSuit.quality)
      },
      weapon: {
        name: asString(pickedWeapon.name, 'FN F2000 Tactical'),
        level: poolWeapon
          ? clamp(asInt(poolWeapon.level, 0), 0, 15)
          : clamp(asInt(pickedWeapon.level !== undefined ? pickedWeapon.level : pickedWeapon.weapon_level, 0), 0, 15),
        rarity: normalizeQuality(pickedWeapon.rarity),
        quality: clamp(asInt(pickedWeapon.quality, 50), 0, 100)
      },
      container: asString(container.name, 'Hive Container'),
      containerQuality: normalizeQuality(container.quality),
      cause: cause,
      buffs: buffs,
      buffQualities: buffQualities,
      avatarUrl: avatarUrl || defaultAvatar,
      custom: false
    };
  }

  function generateFightStats(rng) {
    const random = typeof rng === 'function' ? rng : Math.random;
    const damage = 55 + Math.floor(random() * 45);
    const shots = 2 + Math.floor(random() * 8);
    const hits = [shots, Math.floor(random() * (shots + 1)), Math.floor(random() * 3)];
    return {
      damagePercent: 100,
      damageValue: 60 + Math.floor(random() * 240),
      hits: hits,
      distance: Math.round((1 + random() * 70) * 10) / 10,
      plate: [1 + Math.floor(random() * 5), 8 + Math.floor(random() * 20)],
      contributed: Math.floor(random() * 90),
      hpPercent: 60 + Math.floor(random() * 40),
      shieldPercent: 20 + Math.floor(random() * 70),
      radarAngle: Math.floor(random() * 360)
    };
  }

  // --- report --------------------------------------------------------------

  function validateReport(reason, blocked, mode) {
    const hasReason = Boolean(reason && asString(reason).trim());
    const needsBlock = Boolean(mode && mode.requireBlock);
    const hasBlock = Boolean(blocked);
    return {
      valid: hasReason && (!needsBlock || hasBlock),
      missingReason: !hasReason,
      missingBlock: needsBlock && !hasBlock,
      requiredBlock: needsBlock
    };
  }

  function isAttemptSuccess(reason, blocked, mode) {
    return validateReport(reason, blocked, mode).valid;
  }

  // --- formatting ----------------------------------------------------------

  function formatStopwatchTime(ms) {
    const safe = Math.max(0, Number(ms) || 0);
    const seconds = Math.floor(safe / 1000);
    const milliseconds = Math.floor(safe % 1000);
    return seconds + ':' + String(milliseconds).padStart(3, '0');
  }

  function formatSeconds(ms) {
    return (Math.max(0, Number(ms) || 0) / 1000).toFixed(2) + ' с';
  }

  function formatClock(date) {
    const d = date instanceof Date ? date : new Date(date || Date.now());
    return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
  }

  function getBuffIconClass(buffName) {
    const lower = asString(buffName, '').toLowerCase();
    if (lower.includes('tea') || lower.includes('water') || lower.includes('bottle')) return 'blue-bottle';
    if (lower.includes('drink') || lower.includes('can') || lower.includes('energy')) return 'green-can';
    if (lower.includes('bandage') || lower.includes('medkit') || lower.includes('painkiller')) return 'bandage';
    return 'injector';
  }

  function getThemePalette(themeId, settings) {
    if (themeId === '__dark') return Object.assign({}, DEFAULT_THEME_COLORS);
    if (themeId === '__custom') return normalizeThemeColors(settings && settings.themeColors);
    const saved = ((settings && settings.savedThemes) || []).find(t => t.id === themeId);
    return saved ? normalizeThemeColors(saved.colors) : Object.assign({}, DEFAULT_THEME_COLORS);
  }

  function describeSettingsExport(settings) {
    return JSON.stringify(settings, null, 2);
  }

  function parseImportedSettings(text) {
    const raw = JSON.parse(text);
    if (!raw || typeof raw !== 'object') throw new Error('Файл настроек пуст или повреждён');
    return normalizeSettings(raw);
  }

  return {
    APP_VERSION: APP_VERSION,
    DEFAULT_THEME_COLORS: DEFAULT_THEME_COLORS,
    DEFAULT_SETTINGS: DEFAULT_SETTINGS,
    DEFAULT_PROFILE: DEFAULT_PROFILE,
    CAUSES: CAUSES,
    CAUSE_NAMES: CAUSE_NAMES,
    RARITIES: RARITIES,
    causeName: causeName,
    normalizeQuality: normalizeQuality,
    qualityClass: qualityClass,
    DISPLAY_NAMES: DISPLAY_NAMES,
    displayName: displayName,
    normalizeWeaponVariant: normalizeWeaponVariant,
    normalizeWeaponVariants: normalizeWeaponVariants,
    normalizeLoadoutVariant: normalizeLoadoutVariant,
    normalizeLoadoutVariants: normalizeLoadoutVariants,
    chooseLoadoutVariant: chooseLoadoutVariant,
    chooseWeaponVariant: chooseWeaponVariant,
    formatUpgrade: formatUpgrade,
    normalizeStandardPools: normalizeStandardPools,
    parseStandardPools: parseStandardPools,
    buildStandardPoolsToml: buildStandardPoolsToml,
    TIMER_POSITIONS: TIMER_POSITIONS,
    TIMER_POSITION_NAMES: TIMER_POSITION_NAMES,
    CATALOG_FILES: CATALOG_FILES,
    MAX_ATTEMPTS: MAX_ATTEMPTS,
    clamp: clamp,
    pluralRu: pluralRu,
    makeRng: makeRng,
    createId: createId,
    sanitizeFileName: sanitizeFileName,
    parseToml: parseToml,
    parseTomlValue: parseTomlValue,
    buildOpponentToml: buildOpponentToml,
    buildDatabase: buildDatabase,
    extractTaglines: extractTaglines,
    getTaglineTexts: getTaglineTexts,
    getModeReasons: getModeReasons,
    createMode: createMode,
    normalizeMode: normalizeMode,
    normalizeModes: normalizeModes,
    normalizeSettings: normalizeSettings,
    normalizeProfile: normalizeProfile,
    normalizeAttempt: normalizeAttempt,
    normalizeThemeColors: normalizeThemeColors,
    computeProfileStats: computeProfileStats,
    recordAttempt: recordAttempt,
    buildOpponent: buildOpponent,
    opponentFromCustom: opponentFromCustom,
    resolveAvatarUrl: resolveAvatarUrl,
    generateFightStats: generateFightStats,
    validateReport: validateReport,
    isAttemptSuccess: isAttemptSuccess,
    formatStopwatchTime: formatStopwatchTime,
    formatSeconds: formatSeconds,
    formatClock: formatClock,
    getBuffIconClass: getBuffIconClass,
    getThemePalette: getThemePalette,
    describeSettingsExport: describeSettingsExport,
    parseImportedSettings: parseImportedSettings
  };
});
