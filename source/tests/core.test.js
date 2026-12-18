'use strict';

/**
 * Pure-logic regression suite. Run with:
 *   node source/tests/core.test.js
 * Uses only Node built-ins; the web assets stay framework free.
 */

const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const Core = require('../web/core.js');

const ROOT = path.join(__dirname, '..', '..');

let passed = 0;
let failed = 0;

function test(name, fn) {
  try {
    fn();
    console.log('PASS  ' + name);
    passed += 1;
  } catch (error) {
    console.error('FAIL  ' + name);
    console.error('      ' + String(error && error.message ? error.message : error).replace(/\n/g, '\n      '));
    if (error && error.stack) console.error('      ' + error.stack.split('\n').slice(1, 4).join('\n      '));
    failed += 1;
  }
}

function readCatalog(name) {
  return fs.readFileSync(path.join(__dirname, 'fixtures', 'data', name), 'utf8');
}

function loadDatabase() {
  return Core.buildDatabase({
    weapons: readCatalog('weapons.toml'),
    suits: readCatalog('suits.toml'),
    containers: readCatalog('containers.toml'),
    names: readCatalog('names.toml'),
    factions: readCatalog('factions.toml'),
    buffs: readCatalog('buffs.toml'),
    avatars: readCatalog('avatars.toml'),
    reasons: readCatalog('report_reasons.toml'),
    taglines: readCatalog('mainmenu_text.toml'),
    theme: readCatalog('theme.toml'),
    uiLayout: readCatalog('ui_layout.toml')
  });
}

// --- TOML ------------------------------------------------------------------

test('toml: array of tables and comments', () => {
  const doc = Core.parseToml('# comment\n[[items]]\nname = "AK-203" # tail\nlevel = 10\n\n[[items]]\nname = "VSS"\nlevel = 11\n');
  assert.strictEqual(doc.items.length, 2);
  assert.deepStrictEqual(doc.items[0], { name: 'AK-203', level: 10 });
  assert.strictEqual(doc.items[1].name, 'VSS');
});

test('toml: strings, escapes and literal strings', () => {
  const doc = Core.parseToml('a = "he said \\"hi\\""\nb = \'C:\\path\'\nc = "tab\\there"\n');
  assert.strictEqual(doc.a, 'he said "hi"');
  assert.strictEqual(doc.b, 'C:\\path');
  assert.strictEqual(doc.c, 'tab\there');
});

test('toml: numbers, booleans and floats', () => {
  const doc = Core.parseToml('int = 42\nneg = -7\nfloat = 1.25\nspeed = 2e3\nflag = true\nno = false\n');
  assert.strictEqual(doc.int, 42);
  assert.strictEqual(doc.neg, -7);
  assert.strictEqual(doc.float, 1.25);
  assert.strictEqual(doc.speed, 2000);
  assert.strictEqual(doc.flag, true);
  assert.strictEqual(doc.no, false);
});

test('toml: multiline arrays, inline tables and nested tables', () => {
  const doc = Core.parseToml([
    '[opponent]',
    'name = "Boss"',
    'buffs = [',
    '  "A",',
    '  "B",',
    ']',
    'avatar = { name = "x", colors = ["#a", "#b"] }',
    '',
    '[sounds]',
    'button_click = "click.opus"',
    '',
    '[a.b]',
    'deep = 1'
  ].join('\n'));
  assert.strictEqual(doc.opponent.name, 'Boss');
  assert.deepStrictEqual(doc.opponent.buffs, ['A', 'B']);
  assert.deepStrictEqual(doc.opponent.avatar.colors, ['#a', '#b']);
  assert.strictEqual(doc.sounds.button_click, 'click.opus');
  assert.strictEqual(doc.a.b.deep, 1);
});

test('toml: arrays keep commas inside inline tables', () => {
  const doc = Core.parseToml('list = [ { a = 1, b = 2 }, { a = 3, b = 4 } ]\n');
  assert.strictEqual(doc.list.length, 2);
  assert.strictEqual(doc.list[1].a, 3);
});

// --- database --------------------------------------------------------------

let db;
test('database: real data folder is parsed', () => {
  db = loadDatabase();
  assert.ok(db.weapons.length >= 4, 'weapons=' + db.weapons.length);
  assert.ok(db.suits.length >= 4, 'suits=' + db.suits.length);
  assert.ok(db.buffs.length >= 5, 'buffs=' + db.buffs.length);
  assert.ok(db.reasons.length >= 5, 'reasons=' + db.reasons.length);
  assert.ok(db.taglines.length >= 10, 'taglines=' + db.taglines.length);
  assert.ok(db.avatars.length >= 4, 'avatars=' + db.avatars.length);
  assert.strictEqual(db.weapons[0].name, 'FN F2000 Tactical');
  assert.strictEqual(db.themeOverrides.red, '#ef4a59');
});

test('database: taglines fall back to legacy file', () => {
  const legacy = Core.buildDatabase({ taglinesLegacy: '[[items]]\ntext = "legacy"\n' });
  assert.deepStrictEqual(legacy.taglines, ['legacy']);
});

test('database: items without names are reported', () => {
  const custom = Core.buildDatabase({ buffs: '[[items]]\nname = "A"\n\n[[items]]\nlevel = 3\n' });
  assert.strictEqual(custom.buffs.length, 1);
  assert.strictEqual(custom.warnings.length, 1);
});

test('reasons: basic mode filters standard/all only', () => {
  const reasons = Core.getModeReasons(db, { basic: true });
  assert.strictEqual(reasons.length, 3);
  assert.ok(reasons.every(r => r.mode === 'all' || r.mode === 'standard'));
});

test('reasons: custom mode filters by names and falls back', () => {
  const only = Core.getModeReasons(db, { reasons: ['Невозможная реакция'] });
  assert.strictEqual(only.length, 1);
  assert.strictEqual(only[0].name, 'Невозможная реакция');

  const unknown = Core.getModeReasons(db, { reasons: ['Нет такой причины'] });
  assert.strictEqual(unknown.length, db.reasons.length);
});

// --- modes -----------------------------------------------------------------

test('modes: create clamps countdown and dedupes ids', () => {
  const mode = Core.createMode({ id: 'm1', name: '  Test  ', countdown: 99, requireBlock: true, reasons: ['A', 'A'] }, [{ id: 'm1' }]);
  assert.strictEqual(mode.name, 'Test');
  assert.strictEqual(mode.countdown, 10);
  assert.notStrictEqual(mode.id, 'm1');
  assert.deepStrictEqual(mode.reasons, ['A']);
});

test('modes: malformed entries are dropped', () => {
  const modes = Core.normalizeModes([null, { name: '' }, { name: 'ok', countdown: -3 }]);
  assert.strictEqual(modes.length, 1);
  assert.strictEqual(modes[0].countdown, 1);
});

// --- settings / profile ----------------------------------------------------

test('settings: normalization clamps and fixes legacy values', () => {
  const settings = Core.normalizeSettings({
    countdown: 99,
    respawnDelay: -5,
    timerPosition: 'nope',
    volumes: { button_click: 5, enemy_spawn: -1 },
    customModes: [{ name: 'ok', countdown: 3, reasons: ['a', 'a'] }],
    themeColors: { '--color-bg-dark': 'bad' },
    activeSoundPackId: '__default',
    savedThemes: [{ id: 't1', name: 'T', colors: { '--color-line': '#123456' } }, { id: 't1', name: 'T2', colors: {} }]
  });
  assert.strictEqual(settings.countdown, 10);
  assert.strictEqual(settings.respawnDelay, 0);
  assert.strictEqual(settings.timerPosition, 'top_right');
  assert.strictEqual(settings.volumes.button_click, 1);
  assert.strictEqual(settings.volumes.enemy_spawn, 0);
  assert.strictEqual(settings.customModes.length, 1);
  assert.strictEqual(settings.customModes[0].reasons.length, 1);
  assert.strictEqual(settings.themeColors['--color-bg-dark'], Core.DEFAULT_THEME_COLORS['--color-bg-dark']);
  assert.strictEqual(settings.activeSoundPackId, 'Default');
  assert.strictEqual(settings.wallpaperMode, 'random');
  assert.strictEqual(settings.useCustomOpponents, true);
  assert.strictEqual(settings.customOpponentChance, 60);
  assert.deepStrictEqual(settings.opponentPriorities, {});
  assert.strictEqual(settings.savedThemes.length, 2);
  assert.notStrictEqual(settings.savedThemes[0].id, settings.savedThemes[1].id);
});

test('profile: stats are recomputed from attempts', () => {
  const profile = Core.normalizeProfile({
    attempts: [
      { time: 3.5, success: true, mode: 'm', opponent: 'o', reason: 'r' },
      { time: 1.25, success: true, mode: 'm', opponent: 'o', reason: 'r' },
      { time: 0.5, success: false, mode: 'm', opponent: 'o', reason: '' },
      { time: 'bad', success: true },
      null
    ],
    best: 999,
    completed: 42
  });
  const stats = Core.computeProfileStats(profile);
  assert.strictEqual(stats.total, 3);
  assert.strictEqual(stats.completed, 2);
  assert.strictEqual(stats.best, 1.25);
  assert.strictEqual(stats.average, 2.375);
  assert.strictEqual(profile.best, 1.25);
  assert.strictEqual(profile.completed, 2);
});

test('profile: attempts are capped', () => {
  const profile = { attempts: [], best: null, completed: 0 };
  for (let i = 0; i < 260; i++) {
    Core.recordAttempt(profile, { time: i / 10, success: true, mode: 'm', opponent: 'o', reason: 'r' });
  }
  assert.strictEqual(profile.attempts.length, Core.MAX_ATTEMPTS);
  assert.strictEqual(profile.attempts[profile.attempts.length - 1].time, 25.9);
});

// --- opponents -------------------------------------------------------------

test('opponents: deterministic generation with seeded rng', () => {
  const options = { rng: Core.makeRng(7), customOpponents: [], avatarsByName: {}, defaultAvatarUrl: 'default.png' };
  const first = Core.buildOpponent(db, options);
  const second = Core.buildOpponent(db, { rng: Core.makeRng(7), customOpponents: [], avatarsByName: {}, defaultAvatarUrl: 'default.png' });
  assert.deepStrictEqual(first, second);
  assert.ok(first.name.length > 0);
  assert.strictEqual(first.buffs.length, 4);
  assert.strictEqual(new Set(first.buffs).size, 4);
  assert.ok(first.suit.level >= 0 && first.suit.level <= 15);
  assert.ok(first.weapon.level >= 0 && first.weapon.level <= 15);
  assert.ok(Core.CAUSES.includes(first.cause));
});

test('opponents: custom pool is used when rng hits', () => {
  const custom = Core.opponentFromCustom({
    id: 'x',
    name: 'ArchiveBoss',
    faction: 'Frontier',
    suit: { name: 'Ceramic Wanderer', level: 12 },
    weapon: { name: 'HK XM8', level: 9 },
    container: 'Lunchbox Container',
    cause: 'Head wound',
    buffs: ['Energy drink', 'Painkiller', 'Thermal tea', 'Injector'],
    avatarUrl: '/user/a.png'
  });
  assert.strictEqual(custom.name, 'ArchiveBoss');
  assert.strictEqual(custom.buffs.length, 4);
  assert.strictEqual(custom.avatarUrl, '/user/a.png');
  const opponent = Core.buildOpponent(db, {
    rng: () => 0,
    customOpponents: [custom],
    avatarsByName: {},
    defaultAvatarUrl: 'default.png'
  });
  assert.strictEqual(opponent.name, 'ArchiveBoss');
});

test('opponents: custom pool wins when enabled', () => {
  const custom = Core.opponentFromCustom({
    id: 'x',
    name: 'ArchiveBoss',
    faction: 'Frontier',
    suit: { name: 'Ceramic Wanderer', level: 12 },
    weapon: { name: 'HK XM8', level: 9 },
    container: 'Lunchbox Container',
    cause: 'Head wound',
    buffs: ['Energy drink', 'Painkiller', 'Thermal tea', 'Injector'],
    avatarUrl: '/custom/avatar.png'
  });
  const opponent = Core.buildOpponent(db, {
    rng: () => 0.99,
    customOpponents: [custom],
    avatarsByName: {},
    defaultAvatarUrl: 'default.png'
  });
  assert.strictEqual(opponent.name, 'ArchiveBoss');
  assert.strictEqual(opponent.custom, true);
});

test('opponents: localization maps common game values', () => {
  assert.strictEqual(Core.displayName('factions', 'Covenant'), 'Ковенант');
  assert.strictEqual(Core.displayName('suits', 'Worn Centurion'), 'Потёртый центурион');
  assert.strictEqual(Core.displayName('containers', 'Hive Container'), 'Контейнер «Улей»');
  assert.strictEqual(Core.displayName('buffs', 'Injector'), 'Инъектор');
  assert.strictEqual(Core.causeName('Head wound'), 'Ранение в голову');
  assert.strictEqual(Core.displayName('unknown', 'raw'), 'raw');
});

test('opponents: own custom pool has priority over content example', () => {
  const example = Core.opponentFromCustom({ name: 'Example', userCustom: false });
  const own = Core.opponentFromCustom({ name: 'Mine', userCustom: true });
  const picked = Core.buildOpponent(db, {
    rng: () => 0.99,
    customOpponents: [example, own],
    avatarsByName: {},
    defaultAvatarUrl: 'default.png'
  });
  assert.strictEqual(picked.name, 'Mine');
});

test('opponents: weapon variants round-trip with chances', () => {
  const toml = Core.buildOpponentToml({
    name: 'VariantBoss',
    faction: 'Covenant',
    suit: { name: 'Ceramic Wanderer', level: 10 },
    weapon: { name: 'HK XM8', level: 9, rarity: 'Необычное', quality: 70 },
    weaponMode: 'chance',
    weaponVariants: [
      { name: 'HK XM8', level: 9, rarity: 'Необычное', quality: 70, chance: 70 },
      { name: 'AK-203', level: 10, rarity: 'Обычное', quality: 62, chance: 30 }
    ],
    container: 'Lunchbox Container',
    cause: 'Head wound',
    buffs: ['Injector', 'Painkiller', 'Thermal tea', 'Energy drink']
  }, 'avatar.png');
  const doc = Core.parseToml(toml).opponent;
  assert.strictEqual(doc.weapon_mode, 'chance');
  assert.strictEqual(doc.weapon_variants.length, 2);
  assert.strictEqual(doc.weapon_variants[1].chance, 30);
  const custom = Core.opponentFromCustom({
    name: doc.name,
    weapon_variants: doc.weapon_variants,
    weapon_mode: doc.weapon_mode
  });
  assert.strictEqual(custom.weaponVariants.length, 2);
  const picked = Core.chooseWeaponVariant(custom.weaponVariants, custom.weaponMode, () => 0.1);
  assert.strictEqual(picked.name, 'HK XM8');
});

test('standard pools: one buff is enough to start basic training', () => {
  const opponent = Core.buildOpponent(db, {
    rng: () => 0.1,
    customOpponents: [],
    standardPools: {
      names: ['OneName'],
      factions: ['Covenant'],
      weapons: [{ name: 'OneGun', level: 1, rarity: 'Отмычка', quality: 50 }],
      suits: [{ name: 'OneSuit', level: 1 }],
      containers: ['OneContainer'],
      buffs: ['OneBuff'],
      avatars: ['default_avatar.png']
    },
    avatarsByName: { 'default_avatar.png': '/files/Avatars/default_avatar.png' },
    defaultAvatarUrl: 'default.png'
  });
  assert.ok(opponent);
  assert.strictEqual(opponent.name, 'OneName');
  assert.strictEqual(opponent.buffs.length, 4);
  assert.strictEqual(opponent.buffs[0], 'OneBuff');
});

test('opponents: loadout variants cover suit, weapon, container and buffs', () => {
  const toml = Core.buildOpponentToml({
    name: 'LoadoutBoss',
    faction: 'Covenant',
    weaponMode: 'chance',
    loadoutVariants: [
      {
        suit: { name: 'Suit A', level: 4 },
        weapon: { name: 'Rifle A', level: 7, rarity: 'Редкое', quality: 70 },
        container: 'Container A',
        buffs: ['Buff A', 'Buff B', 'Buff C', 'Buff D'],
        chance: 80
      },
      {
        suit: { name: 'Suit B', level: 9 },
        weapon: { name: 'Rifle B', level: 2, rarity: 'Обычное', quality: 40 },
        container: 'Container B',
        buffs: ['Buff E', 'Buff F', 'Buff G', 'Buff H'],
        chance: 20
      }
    ],
    cause: 'Head wound'
  }, 'avatar.png');
  const doc = Core.parseToml(toml).opponent;
  assert.strictEqual(doc.loadout_variants.length, 2);
  assert.strictEqual(doc.loadout_variants[1].suit, 'Suit B');
  const custom = Core.opponentFromCustom({
    name: doc.name,
    faction: doc.faction,
    loadout_variants: doc.loadout_variants,
    weapon_mode: doc.weapon_mode,
    buffs: doc.buffs,
    suit: { name: doc.suit, level: doc.suit_level },
    weapon: { name: doc.weapon, level: doc.weapon_level },
    container: doc.container
  });
  assert.strictEqual(custom.loadoutVariants.length, 2);
  const chosen = Core.chooseLoadoutVariant(custom.loadoutVariants, 'chance', () => 0.9);
  assert.strictEqual(chosen.suit.name, 'Suit B');
  assert.strictEqual(chosen.weapon.name, 'Rifle B');
  assert.strictEqual(chosen.container, 'Container B');
  assert.deepStrictEqual(chosen.buffs, ['Buff E', 'Buff F', 'Buff G', 'Buff H']);
});

test('quality: tiers, aliases and pool round-trip', () => {
  assert.strictEqual(Core.normalizeQuality('Обычное'), 'Отмычка');
  assert.strictEqual(Core.normalizeQuality('Легендарное'), 'Легенда');
  assert.strictEqual(Core.normalizeQuality('Мастер'), 'Мастер');
  const toml = Core.buildStandardPoolsToml({
    names: ['QName'],
    factions: ['Covenant'],
    weapons: [{ name: 'QGun', level: 1, rarity: 'Легенда', quality: 50 }],
    suits: [{ name: 'QSuit', level: 2, quality: 'Ветеран' }],
    containers: [{ name: 'QContainer', quality: 'Сталкер' }],
    buffs: [{ name: 'QBuff', quality: 'Новичок' }],
    avatars: ['default_avatar.png']
  });
  const pools = Core.parseStandardPools(toml);
  assert.strictEqual(pools.weapons[0].rarity, 'Легенда');
  assert.strictEqual(pools.suits[0].quality, 'Ветеран');
  assert.strictEqual(pools.containers[0].quality, 'Сталкер');
  assert.strictEqual(pools.buffs[0].quality, 'Новичок');
  const opponent = Core.buildOpponent(db, {
    rng: () => 0.1,
    customOpponents: [],
    standardPools: pools,
    avatarsByName: { 'default_avatar.png': '/files/Avatars/default_avatar.png' },
    defaultAvatarUrl: 'default.png'
  });
  assert.strictEqual(opponent.suit.quality, 'Ветеран');
  assert.strictEqual(opponent.containerQuality, 'Сталкер');
  assert.strictEqual(opponent.weapon.rarity, 'Легенда');
  assert.strictEqual(opponent.buffQualities[0], 'Новичок');
});

test('opponents: exclusive item qualities round-trip inside a loadout', () => {
  const toml = Core.buildOpponentToml({
    name: 'ExclusiveBoss',
    faction: 'Frontier',
    weaponMode: 'random',
    loadoutVariants: [{
      suit: { name: 'ExclusiveSuit', level: 5, quality: 'Легенда' },
      weapon: { name: 'ExclusiveGun', level: 7, rarity: 'Мастер', quality: 50 },
      container: 'ExclusiveContainer',
      containerQuality: 'Ветеран',
      buffs: ['ExclusiveBuff'],
      buffQualities: ['Новичок'],
      chance: 100
    }]
  }, 'avatar.png');
  const doc = Core.parseToml(toml).opponent;
  assert.strictEqual(doc.loadout_variants[0].suit_quality, 'Легенда');
  assert.strictEqual(doc.loadout_variants[0].container_quality, 'Ветеран');
  assert.deepStrictEqual(doc.loadout_variants[0].buff_qualities, ['Новичок']);
  const custom = Core.opponentFromCustom({
    name: doc.name,
    loadout_variants: doc.loadout_variants,
    weapon_mode: doc.weapon_mode
  });
  assert.strictEqual(custom.suit.quality, 'Легенда');
  assert.strictEqual(custom.containerQuality, 'Ветеран');
  assert.deepStrictEqual(custom.buffQualities, ['Новичок']);
});

test('opponents: custom chance and priority control selection', () => {
  const first = Core.opponentFromCustom({ id: 'a', name: 'First', userCustom: true });
  const second = Core.opponentFromCustom({ id: 'b', name: 'Second', userCustom: true });
  const picked = Core.buildOpponent(db, {
    rng: () => 0.99,
    customOpponents: [first, second],
    customChance: 100,
    opponentPriorities: { a: 1, b: 100 },
    avatarsByName: {},
    defaultAvatarUrl: 'default.png'
  });
  assert.strictEqual(picked.name, 'Second');

  const fallback = Core.buildOpponent(db, {
    rng: () => 0,
    customOpponents: [first, second],
    customChance: 0,
    standardPools: {
      names: ['Fallback'],
      factions: ['Covenant'],
      weapons: [{ name: 'FallbackGun', level: 1, rarity: 'Обычное', quality: 50 }],
      suits: [{ name: 'FallbackSuit', level: 1 }],
      containers: ['FallbackContainer'],
      buffs: ['A', 'B', 'C', 'D'],
      avatars: ['default_avatar.png']
    },
    avatarsByName: {},
    defaultAvatarUrl: 'default.png'
  });
  assert.strictEqual(fallback.name, 'Fallback');
});

test('standard pools: TOML round-trip and opponent assembly', () => {
  const toml = Core.buildStandardPoolsToml({
    names: ['PoolName'],
    factions: ['Covenant'],
    containers: ['Lunchbox Container'],
    buffs: ['Energy drink', 'Injector', 'Painkiller', 'Thermal tea'],
    avatars: ['default_avatar.png'],
    weapons: [{ name: 'Pool Rifle', rarity: 'Эпическое', quality: 88, level: 6 }],
    suits: [{ name: 'Pool Suit', level: 4 }]
  });
  const pools = Core.parseStandardPools(toml);
  assert.deepStrictEqual(pools.names, ['PoolName']);
  assert.strictEqual(pools.weapons[0].name, 'Pool Rifle');
  assert.strictEqual(pools.suits[0].level, 4);
  const opponent = Core.buildOpponent(db, {
    rng: () => 0.1,
    customOpponents: [],
    standardPools: pools,
    avatarsByName: { 'default_avatar.png': '/files/Avatars/default_avatar.png' },
    defaultAvatarUrl: 'default.png'
  });
  assert.strictEqual(opponent.name, 'PoolName');
  assert.strictEqual(opponent.faction, 'Covenant');
  assert.strictEqual(opponent.weapon.name, 'Pool Rifle');
  assert.strictEqual(opponent.suit.name, 'Pool Suit');
  assert.strictEqual(opponent.container, 'Lunchbox Container');
  assert.strictEqual(opponent.buffs.length, 4);
  assert.ok(opponent.buffs.indexOf('Energy drink') >= 0);
  assert.strictEqual(opponent.avatarUrl, '/files/Avatars/default_avatar.png');
});

test('format: upgrades hide +0', () => {
  assert.strictEqual(Core.formatUpgrade(0), '');
  assert.strictEqual(Core.formatUpgrade(1), '+1');
  assert.strictEqual(Core.formatUpgrade(15), '+15');
});

test('opponents: avatar lookup falls back to another extension', () => {
  const url = Core.resolveAvatarUrl('Avatars/default_avatar.bmp', {
    'default_avatar.png': '/files/Avatars/default_avatar.png'
  }, 'fallback.png');
  assert.strictEqual(url, '/files/Avatars/default_avatar.png');
  assert.strictEqual(Core.resolveAvatarUrl('', {}, 'fallback.png'), 'fallback.png');
});

test('opponents: toml round-trip keeps values', () => {
  const opponent = {
    name: 'Quote "Boss" \\ test',
    faction: 'Covenant',
    suit: { name: 'Ceramic Wanderer', level: 12 },
    weapon: { name: 'HK XM8', level: 9 },
    container: 'Lunchbox Container',
    cause: 'Torso trauma',
    buffs: ['Energy drink', 'Painkiller', 'Thermal tea', 'Injector']
  };
  const toml = Core.buildOpponentToml(opponent, 'avatar.png');
  const parsed = Core.parseToml(toml).opponent;
  assert.strictEqual(parsed.name, opponent.name);
  assert.deepStrictEqual(parsed.buffs, opponent.buffs);
  assert.strictEqual(parsed.suit_level, 12);
  assert.strictEqual(parsed.avatar_image, 'avatar.png');
});

test('opponents: bundled example zip toml parses', () => {
  const toml = fs.readFileSync(path.join(__dirname, 'fixtures', 'example_opponent.toml'), 'utf8');
  const doc = Core.parseToml(toml).opponent;
  assert.strictEqual(doc.name, 'ArchiveBoss');
  assert.strictEqual(doc.buffs.length, 4);
  assert.strictEqual(doc.avatar.colors.length, 2);
  const opponent = Core.opponentFromCustom({
    name: doc.name,
    faction: doc.faction,
    suit: { name: doc.suit, level: doc.suit_level },
    weapon: { name: doc.weapon, level: doc.weapon_level },
    container: doc.container,
    cause: doc.cause,
    buffs: doc.buffs
  });
  assert.strictEqual(opponent.suit.level, 12);
  assert.strictEqual(opponent.weapon.level, 9);
});

// --- report / timing -------------------------------------------------------

test('report: validation matrix', () => {
  assert.strictEqual(Core.validateReport('', false, {}).valid, false);
  assert.strictEqual(Core.validateReport('X', false, {}).valid, true);
  assert.strictEqual(Core.validateReport('X', false, { requireBlock: true }).valid, false);
  assert.strictEqual(Core.validateReport('X', false, { requireBlock: true }).missingBlock, true);
  assert.strictEqual(Core.validateReport('X', true, { requireBlock: true }).valid, true);
});

test('time: stopwatch formatting', () => {
  assert.strictEqual(Core.formatStopwatchTime(0), '0:000');
  assert.strictEqual(Core.formatStopwatchTime(1234), '1:234');
  assert.strictEqual(Core.formatStopwatchTime(60005), '60:005');
  assert.strictEqual(Core.formatClock(new Date(2026, 9, 20, 15, 35)), '15:35');
});

test('russian plural forms', () => {
  const forms = ['секунда', 'секунды', 'секунд'];
  assert.strictEqual(Core.pluralRu(1, ...forms), 'секунда');
  assert.strictEqual(Core.pluralRu(2, ...forms), 'секунды');
  assert.strictEqual(Core.pluralRu(5, ...forms), 'секунд');
  assert.strictEqual(Core.pluralRu(11, ...forms), 'секунд');
  assert.strictEqual(Core.pluralRu(21, ...forms), 'секунда');
  assert.strictEqual(Core.pluralRu(0, ...forms), 'секунд');
});

test('theme: default and custom palettes', () => {
  const palette = Core.getThemePalette('__dark', {});
  assert.strictEqual(palette['--color-bg-dark'], Core.DEFAULT_THEME_COLORS['--color-bg-dark']);
  const custom = Core.getThemePalette('__custom', {
    themeColors: { '--color-bg-dark': '#123456' },
    savedThemes: []
  });
  assert.strictEqual(custom['--color-bg-dark'], '#123456');
});

test('buff icons map to distinct classes', () => {
  assert.strictEqual(Core.getBuffIconClass('Thermal tea'), 'blue-bottle');
  assert.strictEqual(Core.getBuffIconClass('Energy drink'), 'green-can');
  assert.strictEqual(Core.getBuffIconClass('Painkiller'), 'bandage');
  assert.strictEqual(Core.getBuffIconClass('Injector'), 'injector');
});

test('imported settings are validated', () => {
  const settings = Core.parseImportedSettings(JSON.stringify({ countdown: 5, customModes: [{ name: 'speed' }] }));
  assert.strictEqual(settings.countdown, 5);
  assert.strictEqual(settings.customModes.length, 1);
  assert.throws(() => Core.parseImportedSettings('null'));
  assert.throws(() => Core.parseImportedSettings('{bad json'));
});

console.log('');
console.log(passed + ' passed, ' + failed + ' failed');
process.exit(failed === 0 ? 0 : 1);
