const MATERIALS = new Set(['milk', 'clear', 'css', 'glass', 'control', 'reference']);
const MATERIAL_KEY = 'glasshome.material';
const PREFERENCES_KEY = 'glasshome.preferences';

/* One stored object owns every motion/ambience preference. The material preset
   keeps its own older key so existing visitors do not lose their choice. */
const PREF_DEFAULTS = {
  motion: {
    enabled: true, pageEnter: true, sheen: true, nav: true, search: true, clock: true,
    profile: true, music: true, panel: true, material: true, reveal: true, intensity: 50,
    sheenBrightness: 65, sheenRadius: 80
  },
  ambience: { particles: true, meteors: false, sakura: false, trail: false, density: 30 }
};
const FX_ATTRIBUTES = {
  pageEnter: 'fxPageEnter', sheen: 'fxSheen', nav: 'fxNav', search: 'fxSearch',
  clock: 'fxClock', profile: 'fxProfile', music: 'fxMusic', panel: 'fxPanel',
  material: 'fxMaterial', reveal: 'fxReveal'
};
const motionMedia = window.matchMedia('(prefers-reduced-motion: reduce)');
let reducedMotion = motionMedia.matches;

function cloneDefaults(group) {
  return JSON.parse(JSON.stringify(PREF_DEFAULTS[group]));
}

function loadPreferences() {
  const loaded = { motion: cloneDefaults('motion'), ambience: cloneDefaults('ambience') };
  let stored = null;
  try { stored = JSON.parse(localStorage.getItem(PREFERENCES_KEY) || 'null'); } catch { /* storage may be blocked */ }
  if (!stored || typeof stored !== 'object') return loaded;
  for (const group of ['motion', 'ambience']) {
    const defaults = PREF_DEFAULTS[group];
    const source = stored[group];
    if (!source || typeof source !== 'object') continue;
    for (const key of Object.keys(defaults)) {
      const fallback = defaults[key];
      if (typeof fallback === 'boolean' && typeof source[key] === 'boolean') loaded[group][key] = source[key];
      if (typeof fallback === 'number' && Number.isFinite(source[key])) {
        const [min, max] = key === 'sheenRadius' ? [40, 200] : [0, 100];
        loaded[group][key] = Math.min(max, Math.max(min, Math.round(source[key])));
      }
    }
  }
  return loaded;
}

const preferences = loadPreferences();

function savePreferences() {
  try { localStorage.setItem(PREFERENCES_KEY, JSON.stringify(preferences)); } catch { /* private mode */ }
}

function getPreference(path) {
  const [group, key] = path.split('.');
  return preferences[group] ? preferences[group][key] : undefined;
}

function isMotionAllowed(key) {
  if (!preferences.motion.enabled || reducedMotion) return false;
  return !key || preferences.motion[key] !== false;
}

let litSurface = null;
let sheenFrame = 0;
let sheenTimer = 0;

function clearSheen() {
  cancelAnimationFrame(sheenFrame);
  clearTimeout(sheenTimer);
  litSurface?.classList.remove('is-lit');
  litSurface = null;
}

function showSheen(event, tap) {
  if (!isMotionAllowed('sheen')) return;
  const surface = event.target.closest('.material:not(.toast, .settings-button[aria-expanded="true"])');
  if (!surface) return;
  const { clientX, clientY } = event;
  cancelAnimationFrame(sheenFrame);
  sheenFrame = requestAnimationFrame(() => {
    const rect = surface.getBoundingClientRect();
    if (!rect.width || !rect.height || clientX < rect.left || clientX > rect.right ||
        clientY < rect.top || clientY > rect.bottom || surface.matches('[aria-expanded="true"]')) return;
    if (surface !== litSurface) {
      clearSheen();
      litSurface = surface;
    }
    // Create a decorative layer only on visited surfaces, behind their content.
    let light = surface.querySelector('.pointer-light');
    if (!light) {
      light = document.createElement('span');
      light.className = 'pointer-light';
      light.setAttribute('aria-hidden', 'true');
      surface.prepend(light);
    }
    light.classList.toggle('mouse-light', !tap);
    light.style.setProperty('--light-x', `${(clientX - rect.left) / rect.width * 100}%`);
    light.style.setProperty('--light-y', `${(clientY - rect.top) / rect.height * 100}%`);
    surface.classList.add('is-lit');
    clearTimeout(sheenTimer);
    if (tap) sheenTimer = setTimeout(clearSheen, 220);
  });
}

// Scrolling cancels the pointer, so only a completed tap gets a pulse.
document.addEventListener('pointerup', event => {
  if (event.pointerType === 'touch' || event.pointerType === 'pen') showSheen(event, true);
});
document.addEventListener('pointermove', event => {
  if (event.pointerType === 'mouse') showSheen(event, false);
}, { passive: true });
document.addEventListener('pointerout', event => {
  if (event.pointerType !== 'mouse') return;
  const surface = event.target.closest('.material');
  if (surface && !surface.contains(event.relatedTarget)) clearSheen();
});
window.addEventListener('blur', clearSheen);
document.addEventListener('visibilitychange', clearSheen);

function applyPreferences() {
  if (!isMotionAllowed('sheen')) clearSheen();
  const root = document.documentElement;
  root.classList.toggle('motion-off', !preferences.motion.enabled || reducedMotion);
  root.style.setProperty('--motion-scale', (0.7 + preferences.motion.intensity / 100 * 0.6).toFixed(3));
  root.style.setProperty('--mouse-brightness', String(preferences.motion.sheenBrightness / 100));
  root.style.setProperty('--mouse-radius', `${preferences.motion.sheenRadius}px`);
  root.style.setProperty('--ambience-density', (0.5 + preferences.ambience.density / 100).toFixed(3));
  root.dataset.ambienceParticles = preferences.ambience.particles ? 'on' : 'off';
  for (const [key, attribute] of Object.entries(FX_ATTRIBUTES)) {
    root.dataset[attribute] = preferences.motion[key] ? 'on' : 'off';
  }
}
applyPreferences();

/* A single bounded Canvas loop draws the default low-density glow field.
   Hidden pages and disabled/reduced motion stop the scheduler entirely. */
const ambienceCanvas = document.querySelector('#ambience-canvas');
const ambienceContext = ambienceCanvas?.getContext('2d', { alpha: true });
let ambienceParticles = [];
let ambienceFrame = 0;
let ambienceLastFrame = 0;
let ambienceWidth = 0;
let ambienceHeight = 0;
let ambienceDpr = 1;
const ambiencePalette = ['255,255,255', '191,226,255', '255,211,231'];
function resizeAmbience() {
  if (!ambienceCanvas || !ambienceContext) return;
  const phone = matchMedia('(max-width: 700px), (pointer: coarse)').matches;
  const dpr = Math.min(window.devicePixelRatio || 1, phone ? 1.25 : 1.75);
  const amount = Math.round((phone ? 18 : 34) * (.55 + preferences.ambience.density / 100));
  // A scroll that reveals the mobile address bar fires resize; keep the field
  // instead of scattering it again whenever only the viewport height changed.
  const resized = window.innerWidth !== ambienceWidth || window.innerHeight !== ambienceHeight || dpr !== ambienceDpr;
  if (resized && ambienceWidth && ambienceHeight) {
    for (const particle of ambienceParticles) {
      particle.x *= window.innerWidth / ambienceWidth;
      particle.y *= window.innerHeight / ambienceHeight;
    }
  }
  if (resized) {
    ambienceDpr = dpr;
    ambienceWidth = window.innerWidth;
    ambienceHeight = window.innerHeight;
    ambienceCanvas.width = Math.round(ambienceWidth * ambienceDpr);
    ambienceCanvas.height = Math.round(ambienceHeight * ambienceDpr);
    ambienceCanvas.style.width = `${ambienceWidth}px`;
    ambienceCanvas.style.height = `${ambienceHeight}px`;
    ambienceContext.setTransform(ambienceDpr, 0, 0, ambienceDpr, 0, 0);
  }
  if (ambienceParticles.length > amount) ambienceParticles.length = amount;
  while (ambienceParticles.length < amount) ambienceParticles.push({
    x: Math.random() * ambienceWidth, y: Math.random() * ambienceHeight,
    radius: .5 + Math.random(), phase: Math.random() * Math.PI * 2,
    // px per millisecond; at the default density this drifts upward at
    // roughly 6-26 px/s, slow enough to read as dust rather than rain.
    speed: .008 + Math.random() * .024, drift: (Math.random() - .5) * .02,
    alpha: .12 + Math.random() * .25, color: ambiencePalette[Math.floor(Math.random() * ambiencePalette.length)]
  });
}
function drawAmbience(now) {
  ambienceFrame = 0;
  if (!ambienceContext || document.hidden || !isMotionAllowed() || !preferences.ambience.particles) return;
  if (now - ambienceLastFrame < 50) {
    ambienceFrame = requestAnimationFrame(drawAmbience);
    return;
  }
  const elapsed = Math.min(now - (ambienceLastFrame || now), 80);
  ambienceLastFrame = now;
  ambienceContext.clearRect(0, 0, ambienceWidth, ambienceHeight);
  const scale = .5 + preferences.ambience.density / 100;
  for (const particle of ambienceParticles) {
    particle.y -= particle.speed * elapsed * scale;
    particle.x += particle.drift * elapsed * scale + Math.sin(now / 1800 + particle.phase) * .08;
    if (particle.y < -4) { particle.y = ambienceHeight + 3; particle.x = Math.random() * ambienceWidth; }
    if (particle.x < -4) particle.x = ambienceWidth + 3;
    if (particle.x > ambienceWidth + 4) particle.x = -3;
    const pulse = .68 + .32 * Math.sin(now / 950 + particle.phase);
    ambienceContext.beginPath();
    ambienceContext.fillStyle = `rgba(${particle.color}, ${particle.alpha * pulse})`;
    ambienceContext.arc(particle.x, particle.y, particle.radius, 0, Math.PI * 2);
    ambienceContext.fill();
  }
  ambienceFrame = requestAnimationFrame(drawAmbience);
}
function stopAmbience() {
  if (ambienceFrame) cancelAnimationFrame(ambienceFrame);
  ambienceFrame = 0;
  ambienceLastFrame = 0;
  ambienceContext?.clearRect(0, 0, ambienceWidth, ambienceHeight);
}
function syncAmbience() {
  if (!ambienceCanvas || !ambienceContext) return;
  if (document.hidden || !isMotionAllowed() || !preferences.ambience.particles) {
    stopAmbience();
    return;
  }
  resizeAmbience();
  if (!ambienceFrame) ambienceFrame = requestAnimationFrame(drawAmbience);
}
if (ambienceContext) {
  syncAmbience();
  window.addEventListener('resize', syncAmbience, { passive: true });
  document.addEventListener('visibilitychange', syncAmbience);
}

/* Clear the entrance state once the page has landed (or if its animation never
   fires), so the finished keyframes cannot pin transforms above hover styles. */
if (document.documentElement.classList.contains('page-enter')) {
  const finishEntrance = () => document.documentElement.classList.remove('page-enter');
  document.querySelector('.page-footer').addEventListener('animationend', finishEntrance, { once: true });
  window.setTimeout(finishEntrance, 1200);
}

const clock = document.querySelector('#clock');
const dateLine = document.querySelector('#date-line');
const weatherIcon = document.querySelector('#weather-icon');
const weatherText = document.querySelector('#weather-text');
const settingsButton = document.querySelector('#settings-button');
const settingsMenu = document.querySelector('#settings-menu');
const toast = document.querySelector('#toast');

const dateFormat = new Intl.DateTimeFormat('zh-CN', {
  weekday: 'long', month: 'long', day: 'numeric'
});
const clockSlots = Array.from('--:--', character => {
  const slot = document.createElement('span');
  slot.className = character === ':' ? 'clock-colon' : 'clock-digit';
  slot.setAttribute('aria-hidden', 'true');
  const glyph = document.createElement('span');
  glyph.textContent = character;
  slot.append(glyph);
  return slot;
});
clock.replaceChildren(...clockSlots);
function finishRoll(event) {
  if (event.animationName === 'digit-in') event.target.parentElement.classList.remove('rolling');
}
clock.addEventListener('animationend', finishRoll);
clock.addEventListener('animationcancel', finishRoll);
let clockTimer;
let lastMinute;

function updateClock(animate = false) {
  clearTimeout(clockTimer);
  clockSlots.forEach(slot => slot.classList.remove('rolling'));
  if (document.hidden) return;
  const now = new Date();
  const minute = Math.floor(now.getTime() / 60000);
  const roll = animate && minute === lastMinute + 1 && isMotionAllowed('clock');
  const pad = value => String(value).padStart(2, '0');
  const time = `${pad(now.getHours())}:${pad(now.getMinutes())}`;
  clock.dateTime = now.toISOString();
  clock.setAttribute('aria-label', `当前时间 ${time}`);
  clockSlots.forEach((slot, index) => {
    if (slot.textContent === time[index]) return;
    slot.dataset.previous = slot.textContent;
    slot.firstElementChild.textContent = time[index];
    slot.classList.toggle('rolling', roll);
  });
  dateLine.textContent = dateFormat.format(now);
  lastMinute = minute;
  clockTimer = setTimeout(() => updateClock(true), 60000 - now.getTime() % 60000);
}
updateClock();
document.addEventListener('visibilitychange', () => updateClock());
window.addEventListener('pageshow', () => updateClock());

function describeWeather(code) {
  if (code === 0) return ['☀', '晴'];
  if (code === 1) return ['🌤', '大部晴朗'];
  if (code === 2) return ['⛅', '局部多云'];
  if (code === 3) return ['☁', '阴'];
  if ([45, 48].includes(code)) return ['🌫', '有雾'];
  if ([51, 53, 55, 56, 57].includes(code)) return ['🌦', '毛毛雨'];
  if ([61, 63, 65, 66, 67, 80, 81, 82].includes(code)) return ['🌧', '有雨'];
  if ([71, 73, 75, 77, 85, 86].includes(code)) return ['❄', '有雪'];
  if ([95, 96, 99].includes(code)) return ['⛈', '雷雨'];
  return ['🌡', '天气'];
}

function setWeatherMessage(icon, message) {
  weatherIcon.textContent = icon;
  weatherText.textContent = message;
}

async function loadWeather(latitude, longitude, approximate = false) {
  setWeatherMessage('◌', '正在获取天气…');
  const endpoint = new URL('https://api.open-meteo.com/v1/forecast');
  endpoint.search = new URLSearchParams({
    latitude: String(latitude),
    longitude: String(longitude),
    current: 'temperature_2m,weather_code',
    timezone: 'auto'
  }).toString();

  try {
    const response = await fetch(endpoint, { signal: AbortSignal.timeout(10000) });
    if (!response.ok) throw new Error(`Weather API returned ${response.status}`);
    const result = await response.json();
    const current = result.current;
    if (!current || typeof current.temperature_2m !== 'number') throw new Error('Weather data unavailable');
    const [icon, summary] = describeWeather(current.weather_code);
    const suffix = approximate ? ' · 网络估算' : '';
    setWeatherMessage(icon, `${summary} · ${Math.round(current.temperature_2m)}°C${suffix}`);
  } catch {
    setWeatherMessage('☁', '天气暂时不可用');
  }
}

async function loadApproximateWeather() {
  try {
    const response = await fetch('https://ipwho.is/?fields=success,latitude,longitude', {
      signal: AbortSignal.timeout(7000)
    });
    if (!response.ok) throw new Error(`Location API returned ${response.status}`);
    const location = await response.json();
    if (!location.success || typeof location.latitude !== 'number' || typeof location.longitude !== 'number') {
      throw new Error('Approximate location unavailable');
    }
    await loadWeather(location.latitude, location.longitude, true);
  } catch {
    setWeatherMessage('⌖', '天气不可用，请检查网络');
  }
}

if ('geolocation' in navigator) {
  navigator.geolocation.getCurrentPosition(
    ({ coords }) => loadWeather(coords.latitude, coords.longitude),
    () => loadApproximateWeather(),
    { enableHighAccuracy: false, maximumAge: 15 * 60 * 1000, timeout: 9000 }
  );
} else {
  loadApproximateWeather();
}

function applyMaterial(value) {
  if (!MATERIALS.has(value)) return;
  document.body.dataset.material = value;
  document.querySelectorAll('[data-choice]').forEach((button) => {
    button.setAttribute('aria-pressed', String(button.dataset.choice === value));
  });
  try { localStorage.setItem(MATERIAL_KEY, value); } catch { /* Private browsing may block storage. */ }
}

let storedMaterial = 'glass';
try {
  const saved = localStorage.getItem(MATERIAL_KEY);
  if (MATERIALS.has(saved)) storedMaterial = saved;
} catch { /* Keep the default material when storage is unavailable. */ }
applyMaterial(storedMaterial);

document.querySelectorAll('[data-choice]').forEach((button) => {
  button.addEventListener('click', () => applyMaterial(button.dataset.choice));
});

let menuOpen = false;
let menuTimer = 0;

function setMenuOpen(open, { focus = false } = {}) {
  if (menuOpen === open && !(open && settingsMenu.hidden)) return;
  menuOpen = open;
  window.clearTimeout(menuTimer);
  settingsButton.setAttribute('aria-expanded', String(open));
  settingsButton.setAttribute('aria-label', open ? '关闭外观设置' : '打开外观设置');
  settingsMenu.setAttribute('aria-hidden', String(!open));
  settingsMenu.inert = !open;
  settingsButton.parentElement.classList.toggle('is-open', open);
  if (open) {
    settingsMenu.hidden = false;
    settingsContent.scrollTop = 0;
    requestAnimationFrame(() => {
      if (!menuOpen) return;
      settingsMenu.classList.add('is-open');
      if (focus) focusSettingsPanel();
    });
  } else {
    settingsMenu.classList.remove('is-open');
    if (document.activeElement && settingsMenu.contains(document.activeElement)) settingsButton.focus();
    if (!isMotionAllowed('panel')) {
      settingsMenu.hidden = true;
    } else {
      menuTimer = window.setTimeout(() => {
        if (!menuOpen) settingsMenu.hidden = true;
      }, 560);
    }
  }
}
settingsButton.addEventListener('click', () => setMenuOpen(!menuOpen, { focus: !menuOpen }));
settingsButton.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && menuOpen) {
    event.preventDefault();
    setMenuOpen(false);
    settingsButton.focus();
  }
});
document.addEventListener('pointerdown', (event) => {
  if (menuOpen && !event.target.closest('.settings-wrap')) setMenuOpen(false);
});
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && menuOpen) {
    setMenuOpen(false);
    settingsButton.focus();
  }
});

/* Tabs and preference controls inside the settings panel. */
const settingsTabs = settingsMenu.querySelector('.settings-tabs');
const settingsTabButtons = Array.from(settingsTabs.querySelectorAll('[role="tab"]'));
const settingsPanels = Array.from(settingsMenu.querySelectorAll('[role="tabpanel"]'));
const settingsContent = settingsMenu.querySelector('#settings-content');
const motionPanel = settingsMenu.querySelector('#panel-motion');
const prefSwitches = Array.from(settingsMenu.querySelectorAll('[data-pref]'));
const prefRanges = Array.from(settingsMenu.querySelectorAll('[data-range]'));
const RANGE_COPY = {
  'motion.sheenBrightness': {
    output: settingsMenu.querySelector('#sheen-brightness-value'),
    label: value => `${value}%`
  },
  'motion.sheenRadius': {
    output: settingsMenu.querySelector('#sheen-radius-value'),
    label: value => `${value} px`
  },
  'motion.intensity': {
    output: settingsMenu.querySelector('#pref-motion-intensity-value'),
    label: (value) => (value < 35 ? '轻柔' : value > 65 ? '活泼' : '适中')
  },
  'ambience.density': {
    output: settingsMenu.querySelector('#pref-ambience-density-value'),
    label: (value) => (value < 35 ? '偏低' : value > 65 ? '浓郁' : '适中')
  }
};
let activeTabIndex = 0;

function focusSettingsPanel() {
  const panel = settingsPanels[activeTabIndex];
  if (!panel) return;
  const target = activeTabIndex === 0
    ? panel.querySelector('[data-choice][aria-pressed="true"]')
    : panel.querySelector('.switch:not(:disabled)');
  (target || settingsTabButtons[activeTabIndex]).focus();
}

function selectSettingsTab(index, { focus = false, animate = true } = {}) {
  if (!settingsTabButtons.length) return;
  const next = Math.max(0, Math.min(settingsTabButtons.length - 1, index));
  const previous = activeTabIndex;
  activeTabIndex = next;
  settingsTabs.dataset.active = String(next);
  settingsTabButtons.forEach((tab, i) => {
    const selected = i === next;
    tab.setAttribute('aria-selected', String(selected));
    tab.tabIndex = selected ? 0 : -1;
  });
  settingsPanels.forEach((panel, i) => {
    panel.classList.remove('tab-enter-left', 'tab-enter-right');
    const selected = i === next;
    panel.hidden = !selected;
    if (!selected || !animate || next === previous || !isMotionAllowed('panel')) return;
    // Restart the entry animation even when tabs are switched back and forth quickly.
    void panel.offsetWidth;
    panel.classList.add(next > previous ? 'tab-enter-right' : 'tab-enter-left');
  });
  settingsContent.scrollTop = 0;
  if (focus) settingsTabButtons[next].focus();
}

function syncPreferencesUI() {
  prefSwitches.forEach((button) => {
    button.setAttribute('aria-checked', String(Boolean(getPreference(button.dataset.pref))));
  });
  prefRanges.forEach((input) => {
    const value = getPreference(input.dataset.range);
    input.value = String(value);
    // Use the native, step-aligned value, including ranges with a nonzero minimum.
    const min = Number(input.min);
    input.style.setProperty('--range-position', (input.valueAsNumber - min) / (Number(input.max) - min));
    const copy = RANGE_COPY[input.dataset.range];
    if (!copy) return;
    const label = copy.label(value);
    input.setAttribute('aria-valuetext', label);
    if (copy.output) copy.output.textContent = label;
  });
  const masterOff = !preferences.motion.enabled;
  motionPanel.querySelectorAll('.switch, .pref-range').forEach((control) => {
    if (control.dataset.pref === 'motion.enabled') return;
    control.disabled = masterOff || (!preferences.motion.sheen && control.closest('.sheen-controls') !== null);
  });
  const systemNote = settingsMenu.querySelector('#motion-system-note');
  if (systemNote) {
    const reduced = reducedMotion;
    systemNote.textContent = reduced ? '系统已开启“减少动态”，动效当前不会播放。' : '系统“减少动态”优先于这里的设置。';
    systemNote.classList.toggle('is-active', reduced);
  }
}

settingsTabs.addEventListener('click', (event) => {
  const tab = event.target.closest('[role="tab"]');
  if (!tab) return;
  selectSettingsTab(settingsTabButtons.indexOf(tab));
});

settingsTabs.addEventListener('keydown', (event) => {
  const current = settingsTabButtons.indexOf(document.activeElement);
  if (current < 0) return;
  let next = null;
  if (event.key === 'ArrowRight') next = (current + 1) % settingsTabButtons.length;
  if (event.key === 'ArrowLeft') next = (current - 1 + settingsTabButtons.length) % settingsTabButtons.length;
  if (event.key === 'Home') next = 0;
  if (event.key === 'End') next = settingsTabButtons.length - 1;
  if (next === null) return;
  event.preventDefault();
  selectSettingsTab(next, { focus: true });
});

prefSwitches.forEach((button) => {
  button.addEventListener('click', () => {
    if (button.disabled) return;
    const [group, key] = button.dataset.pref.split('.');
    preferences[group][key] = !preferences[group][key];
    savePreferences();
    applyPreferences();
    syncPreferencesUI();
    if (key === 'profile' || key === 'enabled') syncProfileEffects();
    if (key === 'reveal' || key === 'enabled') setupReveal();
    if (key === 'particles' || key === 'enabled') syncAmbience();
  });
});

prefRanges.forEach((input) => {
  input.addEventListener('input', () => {
    const [group, key] = input.dataset.range.split('.');
    preferences[group][key] = Number(input.value);
    savePreferences();
    applyPreferences();
    syncPreferencesUI();
    if (group === 'ambience') syncAmbience();
  });
});

settingsMenu.querySelectorAll('[data-reset]').forEach((button) => {
  button.addEventListener('click', () => {
    const group = button.dataset.reset;
    if (!PREF_DEFAULTS[group]) return;
    preferences[group] = cloneDefaults(group);
    savePreferences();
    applyPreferences();
    syncPreferencesUI();
    if (group === 'motion') {
      syncProfileEffects();
      setupReveal();
    }
    syncAmbience();
  });
});

settingsPanels.forEach((panel) => {
  panel.addEventListener('animationend', (event) => {
    if (event.target !== panel) return;
    panel.classList.remove('tab-enter-left', 'tab-enter-right');
  });
});

motionMedia.addEventListener('change', event => {
  reducedMotion = event.matches;
  applyPreferences();
  syncPreferencesUI();
  syncProfileEffects();
  setupReveal();
  syncAmbience();
  if (reducedMotion && musicAnimations.length) finishMusicTransition();
});

syncPreferencesUI();
selectSettingsTab(0, { animate: false });

const searchForm = document.querySelector('#search-form');
const searchInput = document.querySelector('#search-input');
const searchClear = searchForm.querySelector('.search-clear');
searchClear.hidden = false;
searchClear.addEventListener('click', () => {
  searchInput.value = '';
  searchInput.focus({ preventScroll: true });
  searchInput.dispatchEvent(new Event('input', { bubbles: true }));
});

searchForm.addEventListener('submit', (event) => {
  event.preventDefault();
  const query = searchInput.value.trim();
  if (!query) {
    searchInput.focus();
    return;
  }
  if (isMotionAllowed('search')) searchForm.classList.add('is-submitting');
  window.location.assign(`https://www.bing.com/search?q=${encodeURIComponent(query)}`);
});

const resetSubmit = () => searchForm.classList.remove('is-submitting');
searchForm.querySelector('.search-submit').addEventListener('animationend', resetSubmit);
window.addEventListener('pageshow', resetSubmit);

let toastTimer;
function showToast(message) {
  toast.textContent = message;
  toast.classList.add('is-visible');
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => toast.classList.remove('is-visible'), 2600);
}
// Navigation data stays separate so names and destinations are easy to replace.
const NAVIGATION = {
  daily: [
    { name: '必应', url: 'https://www.bing.com/', icon: 'b', color: '#218ccc' },
    { name: '哔哩哔哩', url: 'https://www.bilibili.com/', icon: 'bili', color: '#e880a2' },
    { name: 'YouTube', url: 'https://www.youtube.com/', icon: '▶', color: '#e85353' },
    { name: 'GitHub', url: 'https://github.com/', icon: 'GH', color: '#35465c' },
    { name: '知乎', url: 'https://www.zhihu.com/', icon: '知', color: '#2679df' },
    { name: '维基百科', url: 'https://www.wikipedia.org/', icon: 'W', color: '#677588' },
    null, null
  ],
  tools: [
    { name: 'DeepSeek', url: 'https://chat.deepseek.com/', icon: 'DS', color: '#536de2' },
    { name: '翻译', url: 'https://www.deepl.com/translator', icon: '译', color: '#315b73' },
    { name: 'MDN', url: 'https://developer.mozilla.org/zh-CN/', icon: 'M_', color: '#303c48' },
    { name: 'Figma', url: 'https://www.figma.com/', icon: 'Fi', color: '#9879bd' },
    { name: 'Unsplash', url: 'https://unsplash.com/', icon: 'U', color: '#458c84' },
    null, null, null
  ]
};

function renderLinks(container, links) {
  links.forEach((site, index) => {
    const tile = document.createElement(site ? 'a' : 'button');
    tile.className = `site-tile material${site ? '' : ' placeholder'}`;
    const icon = document.createElement('span');
    icon.className = 'site-icon';
    icon.setAttribute('aria-hidden', 'true');
    const label = document.createElement('span');
    label.className = 'site-label';
    if (site) {
      tile.href = site.url;
      tile.target = '_blank';
      tile.rel = 'noopener noreferrer';
      tile.title = site.name;
      icon.textContent = site.icon;
      icon.style.setProperty('--icon-bg', site.color);
      if (site.icon.length > 2) icon.style.fontSize = '.8rem';
      label.textContent = site.name;
    } else {
      tile.type = 'button';
      tile.dataset.placeholder = '';
      tile.setAttribute('aria-label', `${container.getAttribute('aria-label')}：预留网址 ${index + 1}`);
      icon.textContent = '+';
      label.textContent = '待添加';
      tile.addEventListener('click', () => showToast('这里先留个位置，网址自定义将在后续接入。'));
    }
    // Keep a quick touch visible for one press transition without holding the link.
    let releaseTimer;
    let pressedAt;
    tile.addEventListener('pointerdown', event => {
      if (event.pointerType === 'mouse' || !event.isPrimary || !isMotionAllowed('nav')) return;
      clearTimeout(releaseTimer);
      pressedAt = performance.now();
      tile.classList.add('is-pressed');
    });
    tile.addEventListener('pointerup', event => {
      if (!event.isPrimary || !tile.classList.contains('is-pressed')) return;
      const remaining = Math.max(0, 120 - (performance.now() - pressedAt));
      releaseTimer = setTimeout(() => tile.classList.remove('is-pressed'), remaining);
    });
    tile.addEventListener('pointercancel', () => tile.classList.remove('is-pressed'));
    tile.append(icon, label);
    container.append(tile);
  });
}
renderLinks(document.querySelector('#daily-links'), NAVIGATION.daily);
renderLinks(document.querySelector('#tool-links'), NAVIGATION.tools);

// Observe the tiles themselves: a visible heading can still have rows below the fold.
const revealMedia = window.matchMedia('(max-width: 700px) and (hover: none)');
const revealed = new WeakSet();
let revealObserver = null;
function clearReveal() {
  revealObserver?.disconnect();
  revealObserver = null;
  document.querySelectorAll('.reveal-pending, .is-revealed').forEach(element => {
    element.classList.remove('reveal-pending', 'is-revealed');
    element.style.removeProperty('--row-delay');
  });
}
function setupReveal() {
  clearReveal();
  if (!revealMedia.matches || !isMotionAllowed('reveal') || !window.IntersectionObserver) return;
  try {
    revealObserver = new IntersectionObserver((entries, observer) => {
      if (observer !== revealObserver) return;
      const visible = entries.filter(entry => entry.isIntersecting)
        .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
      let row = -1;
      let previousTop = -Infinity;
      for (const {target, boundingClientRect} of visible) {
        observer.unobserve(target);
        revealed.add(target);
        if (boundingClientRect.top - previousTop > 1) {
          row++;
          previousTop = boundingClientRect.top;
        }
        target.style.setProperty('--row-delay', `${Math.min(row, 4) * 65}ms`);
        target.classList.replace('reveal-pending', 'is-revealed');
      }
    });
    const candidates = document.querySelectorAll('.profile-card, .music-card, .section-heading, .site-tile, .page-footer');
    for (const element of candidates) {
      if (revealed.has(element)) continue;
      // Layout offsets exclude the temporary transform of the page entrance.
      let top = -window.scrollY;
      for (let node = element; node; node = node.offsetParent) top += node.offsetTop;
      if (top < innerHeight) {
        revealed.add(element);
        continue;
      }
      element.classList.add('reveal-pending');
      revealObserver.observe(element);
    }
  } catch {
    clearReveal();
  }
}
document.addEventListener('animationend', event => {
  if (event.animationName !== 'row-rise') return;
  event.target.classList.remove('is-revealed');
  event.target.style.removeProperty('--row-delay');
});
setupReveal();
revealMedia.addEventListener('change', setupReveal);

/* Profile card: a fixed one-line signature fades between short lines, and the
   corner star occasionally lets a tiny shard drift off. Both are paint only;
   the text is swapped in the DOM, so assistive tech reads the current line. */
const PROFILE_SIGNATURES = [
  '把喜欢的，留在这里。',
  '慢慢来，比较快。',
  '今天也有一点小光亮。',
  '读写之间，去看世界。',
  '留一点时间，给自己。',
  '把日子过成喜欢的样子。'
];
const profileCard = document.querySelector('.profile-card');
const profileSignature = document.querySelector('#profile-signature');
const signatureText = profileSignature.querySelector('.signature-text');
const signatureLive = profileSignature.querySelector('.visually-hidden');
const profileStar = profileCard.querySelector('.profile-star');
let signatureIndex = 0;
let signatureTimer = 0;
let signatureSwapping = false;
let shardTimer = 0;

function showSignature(index) {
  signatureIndex = ((index % PROFILE_SIGNATURES.length) + PROFILE_SIGNATURES.length) % PROFILE_SIGNATURES.length;
  signatureText.textContent = PROFILE_SIGNATURES[signatureIndex];
  signatureText.setAttribute('aria-hidden', 'true');
  signatureLive.textContent = PROFILE_SIGNATURES[signatureIndex];
}

function scheduleSignature() {
  window.clearTimeout(signatureTimer);
  if (!isMotionAllowed('profile')) return;
  signatureTimer = window.setTimeout(rotateSignature, 7000);
}

function rotateSignature() {
  if (!isMotionAllowed('profile') || document.hidden || signatureSwapping) return;
  window.clearTimeout(signatureTimer);
  const next = signatureIndex + 1;
  signatureSwapping = true;
  signatureText.classList.remove('is-entering');
  signatureText.classList.add('is-leaving');
  signatureTimer = window.setTimeout(() => {
    signatureSwapping = false;
    showSignature(next);
    signatureText.classList.remove('is-leaving');
    if (!isMotionAllowed('profile')) return;
    void signatureText.offsetWidth;
    signatureText.classList.add('is-entering');
    scheduleSignature();
  }, 260);
}
signatureText.addEventListener('animationend', (event) => {
  if (event.animationName === 'signature-in') signatureText.classList.remove('is-entering');
});
showSignature(0);

function showShard() {
  if (!isMotionAllowed('profile') || document.hidden) return;
  const rect = profileCard.getBoundingClientRect();
  const star = profileStar.getBoundingClientRect();
  if (!rect.width || !star.width) return;
  // Each shard removes itself when its flight finishes.
  const count = 2 + Math.round(Math.random() * 2);
  for (let i = 0; i < count; i += 1) {
    const shard = document.createElement('span');
    shard.className = 'profile-shard';
    shard.setAttribute('aria-hidden', 'true');
    // Upward-biased spread, so the star sheds a small sparkle rather than a burst.
    const angle = (-Math.PI / 2) + (Math.random() - .5) * Math.PI * 1.5;
    const distance = 14 + Math.random() * 26;
    shard.style.setProperty('--shard-x', `${star.left - rect.left + star.width / 2 + (Math.random() - .5) * 6}px`);
    shard.style.setProperty('--shard-y', `${star.top - rect.top + star.height / 2 + (Math.random() - .5) * 6}px`);
    shard.style.setProperty('--shard-size', `${2 + Math.random() * 2}px`);
    shard.style.setProperty('--shard-dx', `${Math.cos(angle) * distance}px`);
    shard.style.setProperty('--shard-dy', `${Math.sin(angle) * distance}px`);
    shard.style.setProperty('--shard-duration', `${700 + Math.random() * 500}ms`);
    shard.addEventListener('animationend', () => shard.remove(), { once: true });
    profileCard.append(shard);
  }
}

function scheduleShard() {
  window.clearTimeout(shardTimer);
  if (!isMotionAllowed('profile') || document.hidden) return;
  // 6-14 s between bursts; a hidden page waits and catches up when it returns.
  shardTimer = window.setTimeout(() => {
    showShard();
    scheduleShard();
  }, 6000 + Math.random() * 8000);
}

function syncProfileEffects() {
  window.clearTimeout(signatureTimer);
  window.clearTimeout(shardTimer);
  signatureText.classList.remove('is-leaving', 'is-entering');
  signatureSwapping = false;
  profileCard.querySelectorAll('.profile-shard').forEach(shard => shard.remove());
  if (isMotionAllowed('profile') && !document.hidden) {
    scheduleSignature();
    scheduleShard();
  }
}
syncProfileEffects();
document.addEventListener('visibilitychange', syncProfileEffects);

// The two slots reserve space for one physical cover. The compact button stays
// in the grid even while its glass and contents are replaced by the player.
const musicWrap = document.querySelector('.music-wrap');
const musicOpen = document.querySelector('#music-open');
const musicClose = document.querySelector('#music-close');
const musicPanel = document.querySelector('#music-panel');
const musicContent = musicPanel.querySelector('.music-content');
const compactSlot = musicOpen.querySelector('.album-slot');
const playerSlot = musicPanel.querySelector('.album-large');
const musicCover = compactSlot.querySelector('.album-art');
const musicDisc = musicCover.querySelector('.record');
let musicExpanded = false;
let returnMusicFocus = false;
let musicAnimations = [];

function positionMusicPanel() {
  musicPanel.style.setProperty('--music-space', `${musicWrap.parentElement.clientWidth}px`);
  const anchor = musicWrap.getBoundingClientRect();
  const lowestTop = window.innerHeight - 16 - musicPanel.getBoundingClientRect().height;
  // Clamp once at opening. Document scrolling then carries both pieces together.
  const top = Math.max(16, Math.min(anchor.top, lowestTop));
  musicPanel.style.top = `${top - anchor.top}px`;
}

function finishMusicTransition() {
  musicAnimations.forEach(animation => animation.cancel());
  musicAnimations = [];
  musicPanel.classList.remove('is-moving');
  if (!musicExpanded) {
    compactSlot.append(musicCover);
    musicPanel.hidden = true;
    musicWrap.classList.remove('is-expanded');
    if (returnMusicFocus && document.activeElement === document.body) musicOpen.focus({ preventScroll: true });
  }
}

function animateMusic(open) {
  if (!isMotionAllowed('music')) return finishMusicTransition();
  // An interrupted gesture retraces the current frames, including the clip and
  // the cover. No second animation or obsolete completion timer can take over.
  if (musicAnimations.length) {
    musicAnimations.forEach(animation => animation.reverse());
    return;
  }
  musicPanel.classList.add('is-moving');
  const card = musicWrap.getBoundingClientRect();
  const panel = musicPanel.getBoundingClientRect();
  const from = compactSlot.getBoundingClientRect();
  const to = playerSlot.getBoundingClientRect();
  const dy = card.top - panel.top;
  const inset = `${dy}px 0 ${panel.bottom - card.bottom}px ${panel.width - card.width}px`;
  // Both layers follow the same centre. Only the sleeve changes aspect ratio.
  const dx = from.left - to.left + (from.width - to.width) / 2;
  const coverDy = from.top - to.top + (from.height - to.height) / 2;
  const discSize = parseFloat(getComputedStyle(musicWrap).getPropertyValue('--compact-disc'));
  const discScale = discSize / musicDisc.offsetWidth;
  const play = (element, frames) => {
    musicAnimations.push(element.animate(open ? frames : frames.reverse(), {
      duration: open ? 500 : 460, easing: 'cubic-bezier(.32,.72,0,1)', fill: 'both'
    }));
  };
  play(musicPanel, [
    { clipPath: `inset(${inset} round 23px)` },
    { clipPath: 'inset(0 0 0 0 round 27px)' }
  ]);
  play(musicCover, [{ transform: `translate(${dx}px, ${coverDy}px)` }, { transform: 'none' }]);
  play(musicDisc, [{ transform: `scale(${discScale})` }, { transform: 'none' }]);
  play(musicCover.querySelector('.album-sleeve'), [
    { transform: `scale(${from.width / to.width}, ${from.height / to.height})`, borderRadius: '17px' },
    { transform: 'none', borderRadius: '21px' }
  ]);
  play(musicOpen.querySelector('.music-copy'), [{ opacity: 1 }, { opacity: 0 }, { opacity: 0 }]);
  play(musicOpen.querySelector('.expand-icon'), [
    { opacity: 1, transform: 'none' }, { opacity: 0, transform: `translateY(${-dy}px) rotate(75deg) scale(.55)` }
  ]);
  play(musicClose, [
    { opacity: 0, transform: `translateY(${dy}px) rotate(-75deg) scale(.55)` }, { opacity: 1, transform: 'none' }
  ]);
  for (const element of musicPanel.querySelectorAll('.music-heading .eyebrow, .player-info > :not(.album-large), .lyrics-preview, .player-note')) {
    play(element, [{ opacity: 0, transform: 'translateY(10px)' }, { opacity: 0 }, { opacity: 1, transform: 'none' }]);
  }
  musicAnimations[0].onfinish = event => {
    if (event.target === musicAnimations[0]) finishMusicTransition();
  };
}

function setMusicExpanded(open, restoreFocus = true) {
  if (open === musicExpanded) return;
  musicExpanded = open;
  returnMusicFocus = !open && restoreFocus;
  musicOpen.setAttribute('aria-expanded', String(open));
  musicOpen.inert = open;
  if (!open && musicPanel.contains(document.activeElement)) document.activeElement.blur();
  musicPanel.inert = !open;
  if (open) {
    setMenuOpen(false);
    if (musicPanel.hidden) {
      musicWrap.classList.add('is-expanded');
      playerSlot.append(musicCover);
      musicPanel.hidden = false;
      musicContent.scrollTop = 0;
      positionMusicPanel();
    }
    musicClose.focus({ preventScroll: true });
  }
  animateMusic(open);
}

musicOpen.addEventListener('click', () => setMusicExpanded(true));
musicClose.addEventListener('click', () => setMusicExpanded(false));
document.addEventListener('click', event => {
  if (musicExpanded && !musicWrap.contains(event.target)) {
    setMusicExpanded(false, document.activeElement === document.body || musicPanel.contains(document.activeElement));
  }
});
document.addEventListener('keydown', event => {
  if (musicExpanded && event.key === 'Escape') setMusicExpanded(false);
});
window.addEventListener('resize', () => {
  if (musicPanel.hidden) return;
  finishMusicTransition();
  if (musicExpanded) positionMusicPanel();
});

settingsMenu.addEventListener('keydown', (event) => {
  const choices = Array.from(settingsMenu.querySelectorAll('[data-choice]'));
  const index = choices.indexOf(document.activeElement);
  if (index < 0 || !['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
  event.preventDefault();
  const next = event.key === 'Home' ? 0 : event.key === 'End' ? choices.length - 1 :
    (index + (event.key === 'ArrowDown' ? 1 : -1) + choices.length) % choices.length;
  choices[next].focus();
});
