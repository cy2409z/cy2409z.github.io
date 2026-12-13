const MATERIALS = new Set(['milk', 'clear', 'css', 'glass', 'control', 'reference']);
const MATERIAL_KEY = 'glasshome.material';

const clock = document.querySelector('#clock');
const dateLine = document.querySelector('#date-line');
const weatherIcon = document.querySelector('#weather-icon');
const weatherText = document.querySelector('#weather-text');
const settingsButton = document.querySelector('#settings-button');
const settingsMenu = document.querySelector('#settings-menu');
const toast = document.querySelector('#toast');

function updateClock() {
  const now = new Date();
  clock.dateTime = now.toISOString();
  clock.textContent = new Intl.DateTimeFormat('zh-CN', {
    hour: '2-digit', minute: '2-digit', hour12: false
  }).format(now);
  dateLine.textContent = new Intl.DateTimeFormat('zh-CN', {
    weekday: 'long', month: 'long', day: 'numeric'
  }).format(now);
}
updateClock();
window.setInterval(updateClock, 1000);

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
const menuMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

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
    requestAnimationFrame(() => {
      if (!menuOpen) return;
      settingsMenu.classList.add('is-open');
      if (focus) settingsMenu.querySelector('[data-choice][aria-pressed="true"]')?.focus();
    });
  } else {
    settingsMenu.classList.remove('is-open');
    if (document.activeElement && settingsMenu.contains(document.activeElement)) settingsButton.focus();
    if (menuMotion.matches) {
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

document.querySelector('#search-form').addEventListener('submit', (event) => {
  event.preventDefault();
  const query = document.querySelector('#search-input').value.trim();
  if (!query) {
    document.querySelector('#search-input').focus();
    return;
  }
  window.location.assign(`https://www.bing.com/search?q=${encodeURIComponent(query)}`);
});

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
    tile.append(icon, label);
    container.append(tile);
  });
}
renderLinks(document.querySelector('#daily-links'), NAVIGATION.daily);
renderLinks(document.querySelector('#tool-links'), NAVIGATION.tools);

// Native dialog provides focus containment, Escape dismissal, and focus return.
// No audio source is attached: cover, lyrics and controls are intentionally placeholders.
const musicDialog = document.querySelector('#music-dialog');
const musicOpen = document.querySelector('#music-open');
musicOpen.addEventListener('click', () => {
  setMenuOpen(false);
  musicDialog.showModal();
});
document.querySelector('#music-close').addEventListener('click', () => musicDialog.close());
musicDialog.addEventListener('click', (event) => {
  const box = musicDialog.getBoundingClientRect();
  if (event.target === musicDialog && (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom)) {
    musicDialog.close();
  }
});
musicDialog.addEventListener('close', () => musicOpen.focus());

settingsMenu.addEventListener('keydown', (event) => {
  const choices = Array.from(settingsMenu.querySelectorAll('[data-choice]'));
  const index = choices.indexOf(document.activeElement);
  if (index < 0 || !['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
  event.preventDefault();
  const next = event.key === 'Home' ? 0 : event.key === 'End' ? choices.length - 1 :
    (index + (event.key === 'ArrowDown' ? 1 : -1) + choices.length) % choices.length;
  choices[next].focus();
});
