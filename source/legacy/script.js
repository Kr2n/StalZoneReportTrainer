/* ==========================================================================
   StalCraft Report Trainer - Core Game Logic & GUI Managers
   ========================================================================== */

// --- 1. DEFAULT EMBEDDED CONFIG FALLBACKS ---
const DEFAULT_DATA = {
  weapons: [],
  suits: [],
  containers: [],
  names: [],
  factions: [],
  buffs: [],
  avatars: [],
  taglines: [],
  reasons: []
};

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

const LIGHT_THEME_COLORS = {
  '--color-bg-dark': '#e8e4df',
  '--color-panel': '#f5f3f0',
  '--color-panel-header': '#d6d2cc',
  '--color-button': '#ccc8c2',
  '--color-button-hover': '#b8b3ac',
  '--color-text-normal': '#1a1816',
  '--color-text-muted': '#6b6560',
  '--color-accent-red': '#c4323f',
  '--color-accent-green': '#3d8a5a',
  '--color-accent-cyan': '#3a8fa1',
  '--color-line': '#b0aaa4'
};

// --- 2. INDEXEDDB DATABASE MANAGER ---
const DB_NAME = 'ReportTrainerDB';
const DB_VERSION = 1;
const STORE_NAME = 'assetsStore';

function initDB() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = (e) => {
      const db = e.target.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
    request.onsuccess = (e) => resolve(e.target.result);
    request.onerror = (e) => reject(e.target.error);
  });
}

function dbSet(key, value) {
  return initDB().then(db => {
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const request = store.put(value, key);
      request.onsuccess = () => resolve();
      request.onerror = () => reject(request.error);
    });
  });
}

function dbGet(key) {
  return initDB().then(db => {
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const request = store.get(key);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  });
}

// --- 3. TOML PARSER (Regex based) ---
function parseTOML(text) {
  const lines = text.split(/\r?\n/);
  const items = [];
  let currentItem = null;
  const globalTable = {};
  let inItems = false;
  
  for (let rawLine of lines) {
    let line = stripTOMLComments(rawLine).trim();
    if (!line) continue;
    
    if (line === '[[items]]') {
      currentItem = {};
      items.push(currentItem);
      inItems = true;
      continue;
    }
    
    if (line.startsWith('[') && line.endsWith(']')) {
      inItems = false;
      continue;
    }
    
    const eqIdx = line.indexOf('=');
    if (eqIdx >= 0) {
      const key = line.substring(0, eqIdx).trim();
      const val = cleanTOMLValue(line.substring(eqIdx + 1).trim());
      
      if (inItems && currentItem) {
        currentItem[key] = val;
      } else {
        globalTable[key] = val;
      }
    }
  }
  
  return { items, global: globalTable };
}

function stripTOMLComments(line) {
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    if (line[i] === '"' && (i === 0 || line[i - 1] !== '\\')) {
      quoted = !quoted;
    }
    if (line[i] === '#' && !quoted) {
      return line.substring(0, i);
    }
  }
  return line;
}

function cleanTOMLValue(val) {
  val = val.trim();
  if (val.startsWith('"') && val.endsWith('"')) {
    return val.substring(1, val.length - 1);
  }
  if (val.startsWith('[') && val.endsWith(']')) {
    const matches = val.match(/"([^"]+)"/g) || [];
    return matches.map(m => m.substring(1, m.length - 1));
  }
  if (val.startsWith('{') && val.endsWith('}')) {
    const imgMatch = val.match(/image\s*=\s*"([^"]+)"/);
    if (imgMatch) return imgMatch[1];
    return val;
  }
  const num = parseInt(val, 10);
  if (!isNaN(num)) return num;
  return val;
}

// --- 4. GAME STATE VARIABLES ---
let gameDatabase = { ...DEFAULT_DATA, customOpponents: [], wallpapers: [], customAvatars: {} };
let profile = { attempts: [], best: null, completed: 0 };

let settings = { 
  countdown: 3, 
  timerPosition: "top_right",
  customModes: [],
  themeColors: { ...DEFAULT_THEME_COLORS },
  savedThemes: [],
  activeThemeId: '__dark',
  volumes: { button_click: 1, enemy_spawn: 1, report_success: 1 },
  activeSoundPackId: '__default',
  customSoundPacks: []
};

let activeSounds = {
  button_click: null,
  enemy_spawn: null,
  report_success: null
};

let defaultSoundsURLs = {};

function playSound(type) {
  const vol = settings.volumes[type] !== undefined ? settings.volumes[type] : 1;
  if (vol <= 0) return;
  
  let audioSrc = null;

  if (settings.activeSoundPackId === '__default') {
    // If playing default, we can try to use relative paths if we haven't loaded blobs
    // Since files are in root directory:
    const defaultPaths = {
      button_click: "use_button.opus",
      enemy_spawn: "enemy_start.opus",
      report_success: "enemy_end.opus"
    };
    audioSrc = defaultSoundsURLs[type] || defaultPaths[type];
  } else {
    // Find custom pack
    const pack = settings.customSoundPacks.find(p => p.id === settings.activeSoundPackId);
    if (pack && pack.sounds[type]) {
      audioSrc = pack.sounds[type];
    }
  }

  if (audioSrc) {
    const audio = new Audio(audioSrc);
    audio.volume = vol;
    audio.play().catch(e => console.warn('Audio play prevented:', e));
  }
}

// Global hook for button clicks
document.addEventListener('click', (e) => {
  const t = e.target;
  const isClickable = t.closest('button') || 
                      t.closest('.btn-menu') || 
                      t.closest('label') ||
                      t.tagName.toLowerCase() === 'input' ||
                      t.tagName.toLowerCase() === 'select' ||
                      t.tagName.toLowerCase() === 'option' ||
                      t.closest('.custom-checkbox') ||
                      t.closest('.btn-hud') ||
                      t.closest('.btn-modal');
  if (isClickable) {
    playSound('button_click');
  }
});

let taglineIntervalID = null;

let currentGameMode = "basic"; 
let activeModeConfig = {
  name: "Базовая тренировка",
  countdown: 3,
  requireBlock: false,
  reasons: []
};

let activeOpponent = null;
let timerStart = 0;
let timerElapsed = 0;
let timerRequestID = null;

let isReportSent = false;
let selectedReason = "";
let isBlocked = false;

let respawnCountdownVal = 9;
let respawnTimerID = null;
let autoRespawnTimerID = null;

// --- 5. INITIALIZATION ---
window.addEventListener('DOMContentLoaded', async () => {
  await loadProfile();
  await loadSettings();
  await loadDatabase();
  renderLobbyProfile();

  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      const activeScreen = document.querySelector('.screen.active');
      if (activeScreen && activeScreen.id !== 'screen-menu') {
        exitToMenu();
      }
    }
  });

  document.getElementById('data-zip-input').addEventListener('change', importGameDataZip);
  applyThemeColors();
  updateTimerPositionClass();
});

// --- 6. FILE SYSTEM / FOLDER SCANNING ---
async function importGameDataZip(event) {
  const file = event.target.files[0];
  if (!file) return;

  if (typeof JSZip === 'undefined') {
    alert("Ошибка: Библиотека JSZip не загружена.");
    return;
  }

  const statusLabel = document.getElementById('load-status');
  statusLabel.innerText = 'Статус: Чтение архива...';

  const jsZip = new JSZip();
  const tomlFiles = {};
  const wallpaperBlobs = [];
  const avatarBlobs = {};
  const customOpponentZips = [];

  try {
    const zip = await jsZip.loadAsync(file);
    const files = Object.keys(zip.files);

    for (let path of files) {
      if (zip.files[path].dir) continue;
      
      const fileName = path.split('/').pop();

      if (path.includes('data/') || path.endsWith('.toml')) {
        if (fileName.endsWith('.toml')) {
          tomlFiles[fileName] = await zip.files[path].async("string");
        }
      }
      else if (path.includes('Wallpapers/')) {
        if (/\.(png|jpe?g|bmp)$/i.test(path)) {
          wallpaperBlobs.push(await zip.files[path].async("blob"));
        }
      }
      else if (path.includes('Avatars/')) {
        if (/\.(png|jpe?g|bmp)$/i.test(path)) {
          avatarBlobs[fileName] = await zip.files[path].async("blob");
        }
      }
      else if (path.includes('custom_opponents/')) {
        if (fileName.endsWith('.zip')) {
          customOpponentZips.push(await zip.files[path].async("blob"));
        }
      }
    }

    if (Object.keys(tomlFiles).length > 0) {
      const catalogs = ['weapons', 'suits', 'containers', 'names', 'factions', 'buffs', 'avatars', 'taglines', 'reasons'];
      for (let cat of catalogs) {
        let tomlName = `${cat}.toml`;
        if (cat === 'reasons') tomlName = 'report_reasons.toml';
        
        if (tomlFiles[tomlName]) {
          const parsed = parseTOML(tomlFiles[tomlName]);
          if (parsed.items && parsed.items.length > 0) {
            gameDatabase[cat] = parsed.items;
          }
        }
      }

      // Also load mainmenu_text.toml as taglines source
      if (tomlFiles['mainmenu_text.toml']) {
        const parsed = parseTOML(tomlFiles['mainmenu_text.toml']);
        if (parsed.items && parsed.items.length > 0) {
          gameDatabase.taglines = parsed.items;
        }
      }
      await dbSet('toml_catalogs', {
        weapons: gameDatabase.weapons,
        suits: gameDatabase.suits,
        containers: gameDatabase.containers,
        names: gameDatabase.names,
        factions: gameDatabase.factions,
        buffs: gameDatabase.buffs,
        avatars: gameDatabase.avatars,
        taglines: gameDatabase.taglines,
        reasons: gameDatabase.reasons
      });
    }

    if (wallpaperBlobs.length > 0) {
      await dbSet('wallpapers', wallpaperBlobs);
      gameDatabase.wallpapers = wallpaperBlobs;
    }

    if (Object.keys(avatarBlobs).length > 0) {
      await dbSet('custom_avatars', avatarBlobs);
      gameDatabase.customAvatars = avatarBlobs;
    }

    const customOpponentsList = [];
    for (let zipFile of customOpponentZips) {
      try {
        const zip = await JSZip.loadAsync(zipFile);
        const tomlEntry = zip.file('opponent.toml');
        if (tomlEntry) {
          const tomlText = await tomlEntry.async('string');
          const parsed = parseTOML(tomlText);
          if (parsed.global && parsed.global.name) {
            const oppData = parsed.global;
            
            let avatarUrl = '';
            let avatarBlob = null;
            if (oppData.avatar_image) {
              const insideZipImage = zip.file(oppData.avatar_image);
              if (insideZipImage) {
                avatarBlob = await insideZipImage.async('blob');
                avatarUrl = URL.createObjectURL(avatarBlob);
              }
            }
            
            customOpponentsList.push({
              name: oppData.name,
              faction: oppData.faction || 'Frontier',
              suit: { name: oppData.suit || 'Ceramic Wanderer', level: parseInt(oppData.suit_level, 10) || 0 },
              weapon: { name: oppData.weapon || 'HK XM8', level: parseInt(oppData.weapon_level, 10) || 0 },
              container: oppData.container || 'Lunchbox Container',
              cause: oppData.cause || 'Head wound',
              buffs: Array.isArray(oppData.buffs) ? oppData.buffs : ['Energy drink', 'Painkiller', 'Thermal tea', 'Injector'],
              avatarImageName: oppData.avatar_image || '',
              avatarBlob: avatarBlob,
              avatarUrl: avatarUrl
            });
          }
        }
      } catch (err) {
        console.error("Ошибка парсинга ZIP архива противника: ", err);
      }
    }
    
    if (customOpponentsList.length > 0) {
      await dbSet('custom_opponents', customOpponentsList);
      gameDatabase.customOpponents = customOpponentsList;
    }

    statusLabel.innerText = 'Статус: Данные успешно обновлены из архива!';
    renderMainMenuInfo();
    applyRandomWallpaper();
  } catch (err) {
    statusLabel.innerText = 'Статус: Ошибка импорта архива.';
    console.error(err);
  }
}

// --- 7. LOAD AND SAVE FUNCTIONS ---
async function loadDatabase() {
  try {
    const tomls = await dbGet('toml_catalogs');
    if (tomls) {
      Object.assign(gameDatabase, tomls);
    }
    const wps = await dbGet('wallpapers');
    if (wps) gameDatabase.wallpapers = wps;
    
    const avs = await dbGet('custom_avatars');
    if (avs) gameDatabase.customAvatars = avs;

    const opps = await dbGet('custom_opponents');
    if (opps) {
      gameDatabase.customOpponents = opps;
      gameDatabase.customOpponents.forEach(o => {
        if (o.avatarBlob) {
          o.avatarUrl = URL.createObjectURL(o.avatarBlob);
        }
      });
    }

    applyRandomWallpaper();
    
    // Auto-load default_data.zip on first run if database is empty
    if (!tomls) {
      try {
        const res = await fetch('default_data.zip');
        if (res.ok) {
          const blob = await res.blob();
          const file = new File([blob], 'default_data.zip', { type: 'application/zip' });
          await importGameDataZip({ target: { files: [file] } });
        } else {
          console.warn('default_data.zip не найден рядом с index.html');
        }
      } catch (e) {
        console.warn('Браузер заблокировал автоматическую загрузку default_data.zip. Требуется ручная загрузка.', e);
        // We will show a one-time alert to the user so they know
        alert('Первый запуск: Ваш браузер блокирует автоматическую загрузку файлов. Пожалуйста, зайдите в Настройки и выберите файл default_data.zip вручную.');
      }
    }
  } catch (err) {
    console.error('Ошибка загрузки базы данных из IndexedDB:', err);
  }
}

async function loadProfile() {
  const stored = localStorage.getItem('profile');
  if (stored) {
    try {
      profile = JSON.parse(stored);
    } catch {
      profile = { attempts: [], best: null, completed: 0 };
    }
  }
}

function saveProfile() {
  localStorage.setItem('profile', JSON.stringify(profile));
}

async function loadSettings() {
  const stored = localStorage.getItem('settings');
  if (stored) {
    try {
      const parsed = JSON.parse(stored);
      settings.countdown = parsed.countdown !== undefined ? parsed.countdown : 3;
      settings.timerPosition = parsed.timerPosition || "top_right";
      settings.customModes = parsed.customModes || [];
      settings.themeColors = { ...DEFAULT_THEME_COLORS, ...(parsed.themeColors || {}) };
      settings.savedThemes = parsed.savedThemes || [];
      settings.activeThemeId = parsed.activeThemeId || '__dark';
      settings.volumes = parsed.volumes || { button_click: 1, enemy_spawn: 1, report_success: 1 };
      settings.activeSoundPackId = parsed.activeSoundPackId || '__default';
      settings.customSoundPacks = parsed.customSoundPacks || [];
    } catch {
      settings = { 
        countdown: 3, 
        timerPosition: "top_right",
        customModes: [],
        themeColors: { ...DEFAULT_THEME_COLORS },
        savedThemes: [],
        activeThemeId: '__dark',
        volumes: { button_click: 1, enemy_spawn: 1, report_success: 1 },
        activeSoundPackId: '__default',
        customSoundPacks: []
      };
    }
  }
}

function saveSettings() {
  localStorage.setItem('settings', JSON.stringify(settings));
}

// --- 8. GRAPHICS & WALLPAPERS ---
function applyRandomWallpaper() {
  const wOverlay = document.getElementById('wallpaper-overlay');
  
  if (gameDatabase.wallpapers && gameDatabase.wallpapers.length > 0) {
    const randomIndex = Math.floor(Math.random() * gameDatabase.wallpapers.length);
    const blobFile = gameDatabase.wallpapers[randomIndex];
    const imgUrl = URL.createObjectURL(blobFile);
    wOverlay.style.backgroundImage = `url('${imgUrl}')`;
    wOverlay.className = '';
  } else {
    wOverlay.style.backgroundImage = 'none';
    wOverlay.className = 'default-wallpaper';
  }
}

// --- 9. SCREEN TRANSITIONS ---
function showScreen(screenId) {
  document.querySelectorAll('.screen').forEach(scr => scr.classList.remove('active'));
  document.getElementById(`screen-${screenId}`).classList.add('active');
  
  // Stop tagline rotation when leaving menu
  if (screenId !== 'menu') {
    clearInterval(taglineIntervalID);
    taglineIntervalID = null;
  }

  if (screenId === 'settings') {
    renderSettingsScreen();
    setupOpponentCreator();
    renderCustomOpponentsList();
    renderThemeSelector();
  } else if (screenId === 'custom-runs') {
    renderCustomRunsScreen();
  } else if (screenId === 'menu') {
    setRandomTagline();
    startTaglineRotation();
    renderLobbyProfile();
    applyRandomWallpaper();
  }
}

function exitToMenu() {
  cancelAnimationFrame(timerRequestID);
  clearInterval(respawnTimerID);
  clearTimeout(autoRespawnTimerID);
  
  document.getElementById('modal-report').classList.remove('active');
  document.getElementById('modal-sent').classList.remove('active');

  showScreen('menu');
}

// --- 9a. ROTATING TAGLINE LOGIC ---
function getTaglineTexts() {
  const sources = gameDatabase.taglines || [];
  return sources.map(t => t.text || t.value || '').filter(t => t.length > 0);
}

function setRandomTagline() {
  const texts = getTaglineTexts();
  const el = document.getElementById('menu-tagline');
  if (texts.length > 0) {
    el.innerText = texts[Math.floor(Math.random() * texts.length)];
  } else {
    el.innerText = 'тренировка жалоб на скорость';
  }
}

function startTaglineRotation() {
  clearInterval(taglineIntervalID);
  taglineIntervalID = setInterval(() => {
    const el = document.getElementById('menu-tagline');
    el.classList.add('fade-out');
    setTimeout(() => {
      setRandomTagline();
      el.classList.remove('fade-out');
    }, 400);
  }, 30000);
}

// --- 10. TRAINING GAME STATE ---
function startTraining(modeId) {
  currentGameMode = modeId;
  
  if (modeId === 'basic') {
    activeModeConfig = {
      name: "Базовая тренировка",
      countdown: settings.countdown,
      requireBlock: false,
      reasons: gameDatabase.reasons.filter(r => r.mode === 'all' || r.mode === 'standard').map(r => r.name)
    };
  } else {
    const custom = settings.customModes.find(m => m.id === modeId);
    if (custom) {
      activeModeConfig = {
        name: custom.name,
        countdown: custom.countdown,
        requireBlock: custom.requireBlock,
        reasons: custom.reasons || []
      };
    } else {
      alert('Режим не найден, запускается Базовая тренировка.');
      currentGameMode = 'basic';
      startTraining('basic');
      return;
    }
  }

  showScreen('countdown');
  
  isReportSent = false;
  selectedReason = "";
  isBlocked = false;
  document.getElementById('report-reason-select').selectedIndex = 0;
  document.getElementById('report-description').value = '';
  document.getElementById('block-player-checkbox').checked = false;
  document.getElementById('char-counter').innerText = '250';

  const blockCheckContainer = document.querySelector('.checkbox-container');
  if (activeModeConfig.requireBlock) {
    blockCheckContainer.style.opacity = '1';
  } else {
    blockCheckContainer.style.opacity = '0.7';
  }

  generateOpponent();
  let counter = activeModeConfig.countdown;
  const countNum = document.getElementById('countdown-number');
  countNum.innerText = counter;

  const countInterval = setInterval(() => {
    counter--;
    if (counter <= 0) {
      clearInterval(countInterval);
      launchDeathScreen();
    } else {
      countNum.innerText = counter;
    }
  }, 1000);
}

function generateOpponent() {
  const useCustom = gameDatabase.customOpponents.length > 0 && Math.random() < 0.35;
  
  if (useCustom) {
    const idx = Math.floor(Math.random() * gameDatabase.customOpponents.length);
    activeOpponent = gameDatabase.customOpponents[idx];
  } else {
    const suit = pickRandom(gameDatabase.suits, { name: "Worn Centurion", level: 10 });
    const weapon = pickRandom(gameDatabase.weapons, { name: "FN F2000 Tactical", level: 12 });
    const container = pickRandom(gameDatabase.containers, { name: "Hive Container" });
    const nameObj = pickRandom(gameDatabase.names, { value: "NoisyWitness" });
    const factionObj = pickRandom(gameDatabase.factions, { name: "Frontier" });
    const cause = pickRandom(["Head wound", "Torso trauma", "Leg fracture"]);
    
    const buffsList = [];
    const availableBuffs = [...gameDatabase.buffs];
    for (let i = 0; i < 4; i++) {
      if (availableBuffs.length > 0) {
        const rIdx = Math.floor(Math.random() * availableBuffs.length);
        buffsList.push(availableBuffs.splice(rIdx, 1)[0].name);
      } else {
        buffsList.push('Injector');
      }
    }

    activeOpponent = {
      name: nameObj.value || nameObj.name || "NoisyWitness",
      faction: factionObj.name || "Frontier",
      suit: { name: suit.name, level: suit.level || 0 },
      weapon: { name: weapon.name, level: weapon.weapon_level || weapon.level || 0 },
      container: container.name || "Hive Container",
      cause: cause,
      buffs: buffsList,
      avatarImageName: '',
      avatarUrl: 'Avatars/default_avatar.png'
    };
  }

  document.getElementById('death-log-line').innerText = `15:35 Вы погибли от игрока [${activeOpponent.faction}] ${activeOpponent.name}`;
  document.getElementById('death-cause').innerText = activeOpponent.cause;
  document.getElementById('opponent-faction-text').innerText = activeOpponent.faction;
  document.getElementById('opponent-name-text').innerText = activeOpponent.name;
  
  const factionLogoSvg = document.getElementById('faction-logo-svg');
  if (activeOpponent.faction.toLowerCase() === 'covenant') {
    factionLogoSvg.style.color = '#e4e0da';
  } else {
    factionLogoSvg.style.color = 'var(--color-accent-red)';
  }

  document.getElementById('gear-suit').innerText = `${activeOpponent.suit.name} | +${activeOpponent.suit.level}`;
  document.getElementById('gear-weapon').innerText = `${activeOpponent.weapon.name} | +${activeOpponent.weapon.level}`;
  document.getElementById('gear-container').innerText = activeOpponent.container;

  const boostsGrid = document.querySelector('.boosts-grid');
  boostsGrid.innerHTML = '';
  for (let bName of activeOpponent.buffs) {
    const slot = document.createElement('div');
    slot.className = 'boost-slot';
    const icon = document.createElement('div');
    icon.className = 'boost-icon ' + getBuffIconClass(bName);
    slot.appendChild(icon);
    boostsGrid.appendChild(slot);
  }

  const avatarFallback = document.getElementById('avatar-img-fallback');
  const avatarImgEl = document.getElementById('avatar-img-element');

  if (activeOpponent.avatarUrl && activeOpponent.avatarUrl !== 'Avatars/default_avatar.png') {
    avatarFallback.style.display = 'none';
    avatarImgEl.style.display = 'block';
    avatarImgEl.src = activeOpponent.avatarUrl;
  } else if (activeOpponent.avatarImageName && gameDatabase.customAvatars[activeOpponent.avatarImageName]) {
    avatarFallback.style.display = 'none';
    avatarImgEl.style.display = 'block';
    const blob = gameDatabase.customAvatars[activeOpponent.avatarImageName];
    avatarImgEl.src = URL.createObjectURL(blob);
  } else {
    avatarFallback.style.display = 'none';
    avatarImgEl.style.display = 'block';
    avatarImgEl.src = 'Avatars/default_avatar.png';
  }
}

function getBuffIconClass(buffName) {
  const lower = buffName.toLowerCase();
  if (lower.includes('bottle') || lower.includes('water') || lower.includes('tea')) return 'blue-bottle';
  if (lower.includes('drink') || lower.includes('can')) return 'green-can';
  if (lower.includes('bandage') || lower.includes('medkit')) return 'bandage';
  return 'injector';
}

function pickRandom(arr, fallback) {
  if (!arr || arr.length === 0) return fallback;
  return arr[Math.floor(Math.random() * arr.length)];
}

function launchDeathScreen() {
  showScreen('death');

  // Trigger opponent spawn sound
  playSound('enemy_spawn');

  timerStart = performance.now();
  updateStopwatch();

  respawnCountdownVal = 9;
  const btnRespawn = document.getElementById('btn-respawn');
  const respawnText = document.getElementById('respawn-btn-text');
  
  btnRespawn.classList.add('disabled');
  btnRespawn.disabled = true;
  respawnText.innerText = `Ждите ${respawnCountdownVal} секунд`;

  clearInterval(respawnTimerID);
  respawnTimerID = setInterval(() => {
    respawnCountdownVal--;
    if (respawnCountdownVal <= 0) {
      clearInterval(respawnTimerID);
      enableRespawnButtonIfReported();
    } else {
      respawnText.innerText = `Ждите ${respawnCountdownVal} секунд`;
    }
  }, 1000);
}

function updateStopwatch() {
  timerElapsed = performance.now() - timerStart;
  document.getElementById('hud-timer').innerText = formatStopwatchTime(timerElapsed);
  timerRequestID = requestAnimationFrame(updateStopwatch);
}

function formatStopwatchTime(ms) {
  const seconds = Math.floor(ms / 1000);
  const milliseconds = Math.floor(ms % 1000);
  return `${seconds}:${String(milliseconds).padStart(3, '0')}`;
}

function copyOpponentName() {
  if (activeOpponent && activeOpponent.name) {
    navigator.clipboard.writeText(activeOpponent.name)
      .then(() => alert(`Имя ${activeOpponent.name} скопировано в буфер обмена!`))
      .catch(() => {});
  }
}

// --- 11. REPORT MODAL AND TIMER BYPASS ---
function openReportModal() {
  document.getElementById('report-modal-player-name').innerText = activeOpponent.name;
  document.getElementById('report-block-player-name').innerText = activeOpponent.name;

  const selectEl = document.getElementById('report-reason-select');
  selectEl.innerHTML = '<option value="" disabled selected hidden>Выберите причину...</option>';

  const allowedNames = activeModeConfig.reasons || [];
  const filteredReasons = gameDatabase.reasons.filter(r => {
    if (currentGameMode === 'basic') {
      return r.mode === 'all' || r.mode === 'standard';
    }
    return allowedNames.includes(r.name);
  });

  for (let reason of filteredReasons) {
    const opt = document.createElement('option');
    opt.value = reason.name;
    opt.innerText = reason.name;
    selectEl.appendChild(opt);
  }

  document.getElementById('modal-report').classList.add('active');
  validateReportForm();
}

function closeReportModal() {
  document.getElementById('modal-report').classList.remove('active');
}

function updateCharCounter() {
  const textarea = document.getElementById('report-description');
  const countSpan = document.getElementById('char-counter');
  countSpan.innerText = 250 - textarea.value.length;
}

function validateReportForm() {
  selectedReason = document.getElementById('report-reason-select').value;
  isBlocked = document.getElementById('block-player-checkbox').checked;

  const btnSubmit = document.getElementById('btn-submit-report');
  const isValid = selectedReason && (!activeModeConfig.requireBlock || isBlocked);

  if (isValid) {
    btnSubmit.classList.remove('disabled');
    btnSubmit.disabled = false;
  } else {
    btnSubmit.classList.add('disabled');
    btnSubmit.disabled = true;
  }
}

function submitReport() {
  closeReportModal();
  document.getElementById('modal-sent').classList.add('active');
  isReportSent = true;
  
  // Bypasses countdown immediately
  clearInterval(respawnTimerID);
  respawnCountdownVal = 0;
}

function closeSentModal() {
  document.getElementById('modal-sent').classList.remove('active');
  enableRespawnButtonIfReported();
}

function enableRespawnButtonIfReported() {
  const btnRespawn = document.getElementById('btn-respawn');
  const respawnText = document.getElementById('respawn-btn-text');
  
  if (respawnCountdownVal <= 0 && isReportSent) {
    btnRespawn.classList.remove('disabled');
    btnRespawn.disabled = false;
    respawnText.innerText = 'ВОЗРОДИТЬСЯ';
    
    const hint = document.getElementById('respawn-auto-hint');
    hint.style.display = 'block';
    
    let autoSeconds = 297;
    clearInterval(autoRespawnTimerID);
    autoRespawnTimerID = setInterval(() => {
      autoSeconds--;
      if (autoSeconds <= 0) {
        clearInterval(autoRespawnTimerID);
        finishAttempt();
      } else {
        const mins = Math.floor(autoSeconds / 60);
        const secs = autoSeconds % 60;
        hint.innerText = `Через ${mins} мин ${secs} с Вы автоматически возродитесь на выбранной точке`;
      }
    }, 1000);
  } else if (isReportSent) {
    respawnText.innerText = `Ждите ${respawnCountdownVal} секунд`;
  }
}

// --- 12. RESULTS SCREEN ---
function finishAttempt() {
  if (!isReportSent || respawnCountdownVal > 0) return;

  playSound('report_success');

  cancelAnimationFrame(timerRequestID);
  clearInterval(autoRespawnTimerID);

  const attemptTimeSec = +(timerElapsed / 1000).toFixed(3);
  const isSuccess = selectedReason && (!activeModeConfig.requireBlock || isBlocked);

  profile.attempts.push({
    time: attemptTimeSec,
    displayTime: formatStopwatchTime(timerElapsed),
    success: isSuccess,
    mode: activeModeConfig.name,
    opponent: activeOpponent.name,
    reason: selectedReason
  });

  if (profile.attempts.length > 100) {
    profile.attempts = profile.attempts.slice(-100);
  }

  if (isSuccess) {
    profile.completed++;
    if (profile.best === null || attemptTimeSec < profile.best) {
      profile.best = attemptTimeSec;
    }
  }

  saveProfile();

  document.getElementById('result-time').innerText = formatStopwatchTime(timerElapsed);
  document.getElementById('result-time').className = 'result-time ' + (isSuccess ? 'green-text' : 'red-text');
  document.getElementById('result-status').innerText = isSuccess ? 'Задание выполнено' : 'Задание не выполнено';
  document.getElementById('result-reason').innerText = `Причина: ${selectedReason}`;

  document.getElementById('btn-retry-training').onclick = () => startTraining(currentGameMode);

  showScreen('result');
}

// --- 13. STATS & PROFILE ---
function renderLobbyProfile() {
  document.getElementById('profile-total-attempts').innerText = profile.attempts.length;
  document.getElementById('profile-successful-attempts').innerText = profile.completed;
  
  if (profile.best !== null) {
    document.getElementById('profile-best-time').innerText = formatStopwatchTime(profile.best * 1000);
  } else {
    document.getElementById('profile-best-time').innerText = '-';
  }

  const listEl = document.getElementById('menu-attempts-list');
  if (!listEl) return;
  listEl.innerHTML = '';

  const recent = [...profile.attempts].reverse().slice(0, 8);
  if (recent.length === 0) {
    listEl.innerHTML = '<li class="muted text-center" style="font-size: 11px; padding: 25px; border: 1px dashed var(--color-line)">Пока нет сыгранных тренировок.</li>';
    return;
  }

  for (let att of recent) {
    const li = document.createElement('li');
    li.className = 'attempt-list-item ' + (att.success ? 'green-text' : 'red-text');
    
    const mark = att.success ? 'OK' : 'FAIL';
    li.innerHTML = `
      <span>${mark} &nbsp; ${att.displayTime} &nbsp; ${att.opponent}</span>
      <span class="muted">${att.mode}</span>
    `;
    listEl.appendChild(li);
  }
}

// --- 14. SETTINGS ---
function renderSettingsScreen() {
  document.getElementById('settings-countdown-value').innerText = `${settings.countdown} сек.`;
  
  const posNames = {
    top_right: "правый верх",
    top_left: "левый верх",
    bottom_right: "правый низ",
    bottom_left: "левый низ"
  };
  document.getElementById('settings-timer-pos-name').innerText = posNames[settings.timerPosition] || "правый верх";
}

function adjustCountdown(amount) {
  settings.countdown = Math.max(1, Math.min(10, settings.countdown + amount));
  saveSettings();
  renderSettingsScreen();
}

function toggleTimerPosition() {
  const order = ["top_right", "top_left", "bottom_right", "bottom_left"];
  let index = order.indexOf(settings.timerPosition);
  settings.timerPosition = order[(Math.max(index, 0) + 1) % order.length];
  
  saveSettings();
  renderSettingsScreen();
  updateTimerPositionClass();
}

function updateTimerPositionClass() {
  const timer = document.getElementById('hud-timer');
  timer.className = 'hud-timer red-text ' + settings.timerPosition;
}

function resetProfileStats() {
  if (confirm('Вы уверены, что хотите сбросить всю статистику и результаты?')) {
    profile = { attempts: [], best: null, completed: 0 };
    saveProfile();
    alert('Статистика сброшена!');
    exitToMenu();
  }
}

// --- 15. DEDICATED CUSTOM SPEEDRUNS SCREEN ---
function renderCustomRunsScreen() {
  // A. Reasons checklist
  const checklist = document.getElementById('new-run-reasons-checklist');
  checklist.innerHTML = '';

  for (let reason of gameDatabase.reasons) {
    const item = document.createElement('label');
    item.className = 'checkbox-container';
    item.style.fontSize = '11px';
    
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.name = 'new-run-reason-item';
    input.value = reason.name;
    
    const span = document.createElement('span');
    span.className = 'custom-checkbox';

    item.appendChild(input);
    item.appendChild(span);
    item.appendChild(document.createTextNode(' ' + reason.name));
    checklist.appendChild(item);
  }

  // B. Runs selection list
  const listEl = document.getElementById('custom-runs-list');
  listEl.innerHTML = '';

  const modes = settings.customModes || [];
  if (modes.length === 0) {
    listEl.innerHTML = '<li class="muted text-center" style="font-size: 11px; padding: 15px; background: rgba(0,0,0,0.1); border:1px dashed var(--color-line)">Кастомных спидранов нет. Создайте первый справа!</li>';
    return;
  }

  for (let mode of modes) {
    const li = document.createElement('li');
    li.className = 'custom-mode-item panel-corners';
    
    const blockText = mode.requireBlock ? 'блок' : 'жалоба';
    
    // Play button triggers training mode
    const runBtn = document.createElement('button');
    runBtn.className = 'btn-menu';
    runBtn.style.padding = '8px 12px';
    runBtn.style.fontSize = '12px';
    runBtn.style.border = 'none';
    runBtn.style.width = 'calc(100% - 60px)';
    runBtn.innerHTML = `<strong>${mode.name}</strong> <span class="muted" style="font-size: 10px;">(${mode.countdown}с, ${blockText}, ${mode.reasons.length} прич.)</span>`;
    runBtn.onclick = () => startTraining(mode.id);

    const delBtn = document.createElement('button');
    delBtn.className = 'btn-delete-mode';
    delBtn.innerText = 'Удалить';
    delBtn.onclick = (e) => {
      e.stopPropagation();
      deleteCustomRun(mode.id);
    };

    li.appendChild(runBtn);
    li.appendChild(delBtn);
    listEl.appendChild(li);
  }
}

function createCustomRun() {
  const nameInput = document.getElementById('new-run-name');
  const name = nameInput.value.trim();
  if (!name) {
    alert('Пожалуйста, введите название спидрана!');
    return;
  }

  const countdown = parseInt(document.getElementById('new-run-countdown').value, 10) || 3;
  const requireBlock = document.getElementById('new-run-require-block').checked;

  const checkedReasons = [];
  document.querySelectorAll('input[name="new-run-reason-item"]:checked').forEach(cb => {
    checkedReasons.push(cb.value);
  });

  if (checkedReasons.length === 0) {
    alert('Пожалуйста, выберите хотя бы одну причину жалобы!');
    return;
  }

  const newMode = {
    id: 'mode_' + Date.now(),
    name: name,
    countdown: countdown,
    requireBlock: requireBlock,
    reasons: checkedReasons
  };

  settings.customModes.push(newMode);
  saveSettings();

  // Reset inputs
  nameInput.value = '';
  document.getElementById('new-run-countdown').value = 3;
  document.getElementById('new-run-require-block').checked = false;
  document.querySelectorAll('input[name="new-run-reason-item"]').forEach(cb => cb.checked = false);

  renderCustomRunsScreen();
  alert(`Спидран "${name}" успешно создан и добавлен!`);
}

function deleteCustomRun(modeId) {
  if (confirm('Вы уверены, что хотите удалить этот спидран?')) {
    settings.customModes = settings.customModes.filter(m => m.id !== modeId);
    saveSettings();
    renderCustomRunsScreen();
  }
}

// --- 16. GUI CUSTOM OPPONENTS CREATOR (ZIP PACKER) ---
function setupOpponentCreator() {
  const checklist = document.getElementById('new-opp-buffs-checklist');
  checklist.innerHTML = '';

  for (let buff of gameDatabase.buffs) {
    const item = document.createElement('label');
    item.className = 'checkbox-container';
    item.style.fontSize = '11px';
    
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.name = 'new-opp-buff-item';
    input.value = buff.name;
    
    const span = document.createElement('span');
    span.className = 'custom-checkbox';

    item.appendChild(input);
    item.appendChild(span);
    item.appendChild(document.createTextNode(' ' + buff.name));
    checklist.appendChild(item);
  }
}

function createCustomOpponent() {
  const nameInput = document.getElementById('new-opp-name');
  const name = nameInput.value.trim();
  if (!name) {
    alert('Введите имя противника!');
    return;
  }

  const faction = document.getElementById('new-opp-faction').value;
  const suit = document.getElementById('new-opp-suit').value.trim() || 'Ceramic Wanderer';
  const suitLevel = parseInt(document.getElementById('new-opp-suit-level').value, 10) || 0;
  const weapon = document.getElementById('new-opp-weapon').value.trim() || 'HK XM8';
  const weaponLevel = parseInt(document.getElementById('new-opp-weapon-level').value, 10) || 0;
  const container = document.getElementById('new-opp-container').value.trim() || 'Lunchbox Container';
  const cause = document.getElementById('new-opp-cause').value;

  const checkedBuffs = [];
  document.querySelectorAll('input[name="new-opp-buff-item"]:checked').forEach(cb => {
    checkedBuffs.push(cb.value);
  });

  if (checkedBuffs.length !== 4) {
    alert(`Пожалуйста, выберите ровно 4 баффа! Сейчас выбрано: ${checkedBuffs.length}`);
    return;
  }

  const fileInput = document.getElementById('new-opp-avatar-file');
  const file = fileInput.files[0];
  if (!file) {
    alert('Пожалуйста, загрузите изображение аватара (.png или .webp)!');
    return;
  }

  const fileReader = new FileReader();
  fileReader.onload = function(e) {
    const imageBuffer = e.target.result;
    
    // Original extension extraction
    const fileExt = file.name.split('.').pop().toLowerCase();
    const avatarFileName = `opponent_avatar.${fileExt}`;
    
    // Construct opponent.toml text
    const tomlContent = `[opponent]
name = "${name}"
faction = "${faction}"
suit = "${suit}"
suit_level = ${suitLevel}
weapon = "${weapon}"
weapon_level = ${weaponLevel}
container = "${container}"
buffs = [${checkedBuffs.map(b => `"${b}"`).join(', ')}]
cause = "${cause}"
avatar_image = "${avatarFileName}"
`;
    
    // Bundle into ZIP via JSZip
    const zip = new JSZip();
    zip.file("opponent.toml", tomlContent);
    zip.file(avatarFileName, imageBuffer);
    
    zip.generateAsync({type:"blob"}).then(function(content) {
      // Trigger download
      const downloadLink = document.createElement("a");
      downloadLink.href = URL.createObjectURL(content);
      downloadLink.download = `${name}.zip`;
      document.body.appendChild(downloadLink);
      downloadLink.click();
      downloadLink.remove();
      
      // Inject opponent object into current session
      const newOpponentObj = {
        name: name,
        faction: faction,
        suit: { name: suit, level: suitLevel },
        weapon: { name: weapon, level: weaponLevel },
        container: container,
        cause: cause,
        buffs: checkedBuffs,
        avatarImageName: avatarFileName,
        avatarBlob: file, 
        avatarUrl: URL.createObjectURL(file) 
      };
      
      gameDatabase.customOpponents.push(newOpponentObj);
      
      // Save updated custom opponents array in IndexedDB
      dbSet('custom_opponents', gameDatabase.customOpponents);
      
      // Clear forms
      nameInput.value = '';
      document.getElementById('new-opp-suit').value = 'Ceramic Wanderer';
      document.getElementById('new-opp-suit-level').value = 12;
      document.getElementById('new-opp-weapon').value = 'HK XM8';
      document.getElementById('new-opp-weapon-level').value = 9;
      document.getElementById('new-opp-container').value = 'Lunchbox Container';
      fileInput.value = '';
      document.querySelectorAll('input[name="new-opp-buff-item"]').forEach(cb => cb.checked = false);

      renderCustomOpponentsList();
      renderMainMenuInfo();
      alert(`Противник "${name}" успешно создан! Zip-архив загружен и добавлен в сессию.`);
    });
  };
  fileReader.readAsArrayBuffer(file);
}

// --- 17. LOADED CUSTOM OPPONENTS VIEWER LIST ---
function renderCustomOpponentsList() {
  const listEl = document.getElementById('settings-custom-opponents-list');
  listEl.innerHTML = '';

  const opponents = gameDatabase.customOpponents || [];
  if (opponents.length === 0) {
    listEl.innerHTML = '<li class="muted text-center" style="font-size: 11px; padding: 12px; background: rgba(0,0,0,0.1); border: 1px dashed var(--color-line)">Кастомных противников в базе нет.</li>';
    return;
  }

  opponents.forEach((opp, idx) => {
    const li = document.createElement('li');
    li.className = 'custom-opponent-item panel-corners';

    // Image thumbnail
    const thumbWrapper = document.createElement('div');
    thumbWrapper.className = 'opp-thumbnail-wrapper';
    const img = document.createElement('img');
    img.className = 'opp-thumbnail-img';
    img.src = opp.avatarUrl || 'Avatars/default_avatar.png';
    thumbWrapper.appendChild(img);

    // Stats specs
    const specs = document.createElement('div');
    specs.className = 'opp-specs';
    specs.innerHTML = `
      <div><strong>[${opp.faction}] ${opp.name}</strong></div>
      <div class="opp-specs-line">${opp.suit.name} (+${opp.suit.level}) / ${opp.weapon.name} (+${opp.weapon.level}) / ${opp.container}</div>
    `;

    const delBtn = document.createElement('button');
    delBtn.className = 'btn-delete-mode';
    delBtn.innerText = 'Удалить';
    delBtn.onclick = () => {
      if (confirm(`Вы уверены, что хотите удалить кастомного противника "${opp.name}" из сессии?`)) {
        gameDatabase.customOpponents.splice(idx, 1);
        dbSet('custom_opponents', gameDatabase.customOpponents);
        renderCustomOpponentsList();
        renderMainMenuInfo();
      }
    };

    li.appendChild(thumbWrapper);
    li.appendChild(specs);
    li.appendChild(delBtn);
    listEl.appendChild(li);
  });
}

// --- 18. GUI THEMING SYSTEM ---
function applyThemeColors() {
  const colors = settings.themeColors || DEFAULT_THEME_COLORS;
  for (let [variable, value] of Object.entries(colors)) {
    document.documentElement.style.setProperty(variable, value);
    const inputId = 'color-' + variable.replace('--color-', '');
    const input = document.getElementById(inputId);
    if (input) input.value = value;
  }
}

function updateThemeColor(variable, value) {
  document.documentElement.style.setProperty(variable, value);
  settings.themeColors[variable] = value;
  // Mark as custom (modified from preset)
  settings.activeThemeId = '__custom';
  const sel = document.getElementById('theme-selector');
  if (sel) {
    // Ensure "Пользовательская" option exists
    let customOpt = sel.querySelector('option[value="__custom"]');
    if (!customOpt) {
      customOpt = document.createElement('option');
      customOpt.value = '__custom';
      customOpt.innerText = '— Пользовательская (изменённая) —';
      sel.insertBefore(customOpt, sel.children[2]); // after Dark and Light
    }
    sel.value = '__custom';
  }
  saveSettings();
}

function resetThemeToDefault() {
  settings.themeColors = { ...DEFAULT_THEME_COLORS };
  settings.activeThemeId = '__dark';
  saveSettings();
  applyThemeColors();
  renderThemeSelector();
}

function applySelectedTheme() {
  const sel = document.getElementById('theme-selector');
  const val = sel.value;

  if (val === '__dark') {
    settings.themeColors = { ...DEFAULT_THEME_COLORS };
    settings.activeThemeId = '__dark';
  } else if (val === '__light') {
    settings.themeColors = { ...LIGHT_THEME_COLORS };
    settings.activeThemeId = '__light';
  } else {
    // Saved custom theme
    const saved = (settings.savedThemes || []).find(t => t.id === val);
    if (saved) {
      settings.themeColors = { ...saved.colors };
      settings.activeThemeId = saved.id;
    }
  }

  saveSettings();
  applyThemeColors();
}

function saveCurrentTheme() {
  const name = prompt('Введите название для темы:');
  if (!name || !name.trim()) return;

  const newTheme = {
    id: 'theme_' + Date.now(),
    name: name.trim(),
    colors: { ...settings.themeColors }
  };

  if (!settings.savedThemes) settings.savedThemes = [];
  settings.savedThemes.push(newTheme);
  settings.activeThemeId = newTheme.id;
  saveSettings();
  renderThemeSelector();
  alert(`Тема "${name.trim()}" сохранена!`);
}

function deleteSelectedTheme() {
  const sel = document.getElementById('theme-selector');
  const val = sel.value;

  if (val === '__dark' || val === '__light' || val === '__custom') {
    alert('Встроенные темы нельзя удалить.');
    return;
  }

  const theme = (settings.savedThemes || []).find(t => t.id === val);
  if (!theme) {
    alert('Тема не найдена.');
    return;
  }

  if (confirm(`Удалить тему "${theme.name}"?`)) {
    settings.savedThemes = settings.savedThemes.filter(t => t.id !== val);
    settings.activeThemeId = '__dark';
    settings.themeColors = { ...DEFAULT_THEME_COLORS };
    saveSettings();
    applyThemeColors();
    renderThemeSelector();
  }
}

function renderThemeSelector() {
  const sel = document.getElementById('theme-selector');
  if (!sel) return;

  // Clear everything except the first two built-in options
  while (sel.children.length > 2) {
    sel.removeChild(sel.lastChild);
  }

  // Add "custom modified" option if needed
  if (settings.activeThemeId === '__custom') {
    const customOpt = document.createElement('option');
    customOpt.value = '__custom';
    customOpt.innerText = '— Пользовательская (изменённая) —';
    sel.appendChild(customOpt);
  }

  // Add saved custom themes
  const saved = settings.savedThemes || [];
  for (let theme of saved) {
    const opt = document.createElement('option');
    opt.value = theme.id;
    opt.innerText = '★ ' + theme.name;
    sel.appendChild(opt);
  }

  // Select the active one
  sel.value = settings.activeThemeId || '__dark';
}

// --- 19. SETTINGS EXPORT / IMPORT ---
function exportThemeAndSettings() {
  const dataStr = "data:text/json;charset=utf-8," + encodeURIComponent(JSON.stringify(settings, null, 2));
  const downloadAnchor = document.createElement('a');
  downloadAnchor.setAttribute("href", dataStr);
  downloadAnchor.setAttribute("download", "settings.json");
  document.body.appendChild(downloadAnchor);
  downloadAnchor.click();
  downloadAnchor.remove();
}

function importThemeAndSettings(event) {
  const file = event.target.files[0];
  if (!file) return;

  const reader = new FileReader();
  reader.onload = async (e) => {
    try {
      const parsed = JSON.parse(e.target.result);
      if (parsed) {
        settings.countdown = parsed.countdown !== undefined ? parsed.countdown : 3;
        settings.timerPosition = parsed.timerPosition || "top_right";
        settings.customModes = parsed.customModes || [];
        settings.themeColors = { ...DEFAULT_THEME_COLORS, ...(parsed.themeColors || {}) };
        settings.savedThemes = parsed.savedThemes || [];
        settings.activeThemeId = parsed.activeThemeId || '__dark';
        
        saveSettings();
        applyThemeColors();
        renderSettingsScreen();
        renderThemeSelector();
        updateTimerPositionClass();
        alert('Настройки успешно импортированы!');
      }
    } catch (err) {
      alert('Ошибка при импорте файла настроек: ' + err.message);
    }
  };
  reader.readAsText(file);
}

// --- 20. SOUND PACKS & VOLUME MANAGEMENT ---
function updateVolume(type, val) {
  settings.volumes[type] = parseFloat(val);
  saveSettings();
}

async function importSoundpack(event) {
  const file = event.target.files[0];
  if (!file) return;

  if (typeof JSZip === 'undefined') {
    alert("Ошибка: Библиотека JSZip не загружена.");
    return;
  }

  const jsZip = new JSZip();
  try {
    const zip = await jsZip.loadAsync(file);
    const files = Object.keys(zip.files);
    
    let tomlFile = null;
    let opusFiles = {};

    for (let path of files) {
      if (path.endsWith('.toml')) tomlFile = path;
      if (path.endsWith('.opus')) {
        const name = path.split('/').pop();
        opusFiles[name] = await zip.files[path].async("blob");
      }
    }

    if (!tomlFile) {
      alert("В архиве не найден файл .toml с настройками пака.");
      return;
    }

    const tomlStr = await zip.files[tomlFile].async("string");
    const parsed = parseTOML(tomlStr); // Very simple parser for key=value
    
    let packName = parsed.name || parsed.name_ || "Импортированный пак";
    let btnClick = parsed.sounds?.button_click || "use_button.opus";
    let enemySpawn = parsed.sounds?.enemy_spawn || "enemy_start.opus";
    let reportSuccess = parsed.sounds?.report_success || "enemy_end.opus";

    // Read values manually if parseTOML failed to parse nested [sounds] properly
    const lines = tomlStr.split('\n');
    lines.forEach(l => {
      const parts = l.split('=');
      if (parts.length === 2) {
        const k = parts[0].trim();
        const v = parts[1].trim().replace(/"/g, '');
        if (k === 'name') packName = v;
        if (k === 'button_click') btnClick = v;
        if (k === 'enemy_spawn') enemySpawn = v;
        if (k === 'report_success') reportSuccess = v;
      }
    });

    const newPack = {
      id: 'soundpack_' + Date.now(),
      name: packName,
      sounds: {}
    };

    if (opusFiles[btnClick]) newPack.sounds.button_click = URL.createObjectURL(opusFiles[btnClick]);
    if (opusFiles[enemySpawn]) newPack.sounds.enemy_spawn = URL.createObjectURL(opusFiles[enemySpawn]);
    if (opusFiles[reportSuccess]) newPack.sounds.report_success = URL.createObjectURL(opusFiles[reportSuccess]);

    if (!settings.customSoundPacks) settings.customSoundPacks = [];
    settings.customSoundPacks.push(newPack);
    settings.activeSoundPackId = newPack.id;
    saveSettings();
    renderSoundpackSelector();
    alert(`Пак звуков "${packName}" успешно загружен!`);
  } catch (err) {
    alert("Ошибка при чтении архива пака звуков: " + err.message);
  }
}

function applySelectedSoundpack() {
  const sel = document.getElementById('soundpack-selector');
  settings.activeSoundPackId = sel.value;
  saveSettings();
}

function deleteSelectedSoundpack() {
  const sel = document.getElementById('soundpack-selector');
  const val = sel.value;

  if (val === '__default') {
    alert('Стандартный пак нельзя удалить.');
    return;
  }

  const pack = (settings.customSoundPacks || []).find(p => p.id === val);
  if (!pack) return;

  if (confirm(`Удалить пак "${pack.name}"?`)) {
    settings.customSoundPacks = settings.customSoundPacks.filter(p => p.id !== val);
    settings.activeSoundPackId = '__default';
    saveSettings();
    renderSoundpackSelector();
  }
}

function renderSoundpackSelector() {
  const sel = document.getElementById('soundpack-selector');
  if (!sel) return;

  while (sel.children.length > 1) {
    sel.removeChild(sel.lastChild);
  }

  const packs = settings.customSoundPacks || [];
  for (let pack of packs) {
    const opt = document.createElement('option');
    opt.value = pack.id;
    opt.innerText = pack.name;
    sel.appendChild(opt);
  }

  sel.value = settings.activeSoundPackId || '__default';
}

// Add these to init
document.addEventListener('DOMContentLoaded', () => {
  if (document.getElementById('soundpack-selector')) {
    renderSoundpackSelector();
    // Update volume sliders from settings
    if (settings.volumes) {
      if (document.getElementById('vol-btn')) document.getElementById('vol-btn').value = settings.volumes.button_click !== undefined ? settings.volumes.button_click : 1;
      if (document.getElementById('vol-spawn')) document.getElementById('vol-spawn').value = settings.volumes.enemy_spawn !== undefined ? settings.volumes.enemy_spawn : 1;
      if (document.getElementById('vol-report')) document.getElementById('vol-report').value = settings.volumes.report_success !== undefined ? settings.volumes.report_success : 1;
    }
  }
});
