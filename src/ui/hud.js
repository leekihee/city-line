// A small, quiet HUD for manual mode: the clock and sky, the district and the next junction, the speed,
// two buttons (photo mode, sound) and the camera's name as it changes. Hidden in director mode.
import { SHOT_NAMES } from '../camera/director.js';

const ICON = {
  photo: '<svg viewBox="0 0 24 24"><rect x="3" y="7" width="18" height="13" rx="2"/><circle cx="12" cy="13.5" r="3.6"/><path d="M8.5 7l1.6-2.5h3.8L15.5 7"/></svg>',
  on: '<svg viewBox="0 0 24 24"><path d="M4 9.5h4l5-4v13l-5-4H4z"/><path d="M16.5 9a4 4 0 010 6M18.8 6.5a7.5 7.5 0 010 11"/></svg>',
  gear: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="3.2"/><path d="M12 2.8v2.6M12 18.6v2.6M2.8 12h2.6M18.6 12h2.6M5.5 5.5l1.8 1.8M16.7 16.7l1.8 1.8M5.5 18.5l1.8-1.8M16.7 7.3l1.8-1.8"/><circle cx="12" cy="12" r="6.6"/></svg>',
  off: '<svg viewBox="0 0 24 24"><path d="M4 9.5h4l5-4v13l-5-4H4z"/><path d="M17 9.5l4 5M21 9.5l-4 5"/></svg>',
};

function clock(t) {
  // golden hour 17:05 → blue hour about 18:35
  const minutes = 17 * 60 + 5 + t * 90;
  const h = Math.floor(minutes / 60), m = Math.floor(minutes % 60);
  return `${h}:${String(m).padStart(2, '0')}`;
}
function sky(t, rain) {
  if (rain > 0.3) return t < 0.5 ? 'Overcast · rain' : t < 0.72 ? 'Dusk · rain' : 'Night · rain';
  if (t < 0.3) return 'Golden hour · clear';
  if (t < 0.5) return 'Sunset · high cloud';
  if (t < 0.72) return 'Dusk · city lights';
  return 'Blue hour · night';
}

export function createHud({ enabled, read, onPhoto, sound, quality, weather }) {
  const root = document.createElement('div');
  root.id = 'hud';
  root.innerHTML = `
    <section class="tl"><div class="time">--:--</div><div class="rule"></div><div class="sky"></div></section>
    <section class="tr"><div class="caps">Now passing</div><div class="name"></div><div class="next"></div></section>
    <section class="br"><div class="kmh">0</div><div class="unit">km/h</div><div class="gauge"><i></i></div></section>
    <nav class="bl"><button class="photo" data-tip="Photo mode (H)">${ICON.photo}</button><button class="sound" data-tip="Sound (M)">${ICON.off}</button><button class="gear" data-tip="Graphics (Q) · Weather (R)">${ICON.gear}</button>
      <div class="menu" role="menu"><div class="caps">Graphics</div></div></nav>
    <div class="label"></div>`;
  document.body.appendChild(root);
  const $ = (s) => root.querySelector(s);
  const el = { time: $('.time'), sky: $('.sky'), name: $('.name'), next: $('.next'), kmh: $('.kmh'), gauge: $('.gauge i'), label: $('.label'), sound: $('.sound') };
  $('.photo').addEventListener('click', (e) => { e.stopPropagation(); onPhoto(); });
  el.sound.addEventListener('click', (e) => { e.stopPropagation(); sound.toggle(); });
  const menu = $('.menu');
  const cur = quality.current();
  for (const id of quality.order) {
    const b = document.createElement('button');
    b.className = 'opt' + (id === cur.id ? ' on' : '');
    b.textContent = id === 'auto' ? 'Auto (60 fps)' : quality.presets[id].label;
    b.addEventListener('click', (e) => { e.stopPropagation(); if (id !== cur.id) quality.pick(id); });
    menu.appendChild(b);
  }
  const wcap = document.createElement('div');
  wcap.className = 'caps';
  wcap.style.marginTop = '10px';
  wcap.textContent = 'Weather';
  menu.appendChild(wcap);
  const WL = { auto: 'Auto', clear: 'Clear', rain: 'Rain' };
  const wButtons = weather.order.map((id) => {
    const b = document.createElement('button');
    b.className = 'opt';
    b.textContent = WL[id] ?? id;
    b.addEventListener('click', (e) => { e.stopPropagation(); weather.pick(id); });
    menu.appendChild(b);
    return [id, b];
  });
  const syncWeather = () => { for (const [id, b] of wButtons) b.classList.toggle('on', id === weather.current()); };
  syncWeather();
  $('.gear').addEventListener('click', (e) => { e.stopPropagation(); menu.classList.toggle('open'); });
  addEventListener('pointerdown', (e) => { if (!menu.contains(e.target) && !e.target.closest?.('.gear')) menu.classList.remove('open'); });

  let photo = false, visible = false, labelUntil = 0, lastSound = '';
  return {
    get photo() { return photo; },
    syncWeather,
    setPhoto(on) { photo = on; root.classList.toggle('photo', on); },
    togglePhoto() { this.setPhoto(!photo); },
    show() { visible = enabled; root.classList.toggle('show', visible); },
    setDirector(on) { root.classList.toggle('director', on); },
    flash(text, ms = 2600) { el.label.textContent = text; labelUntil = performance.now() + ms; },
    shot(id) { this.flash(SHOT_NAMES[id] ?? id); },
    update(now) {
      if (!visible) return;
      const r = read();
      el.time.textContent = clock(r.t);
      el.sky.textContent = sky(r.t, r.rain ?? 0);
      el.name.textContent = r.district;
      el.next.textContent = r.nextStreet !== null ? `Next junction ${Math.max(0, Math.round(r.nextStreet))} m` : '';
      const kmh = Math.round(r.speed * 3.6);
      el.kmh.textContent = kmh;
      el.gauge.style.width = `${Math.min(100, (kmh / 130) * 100)}%`;
      el.label.classList.toggle('on', now < labelUntil);
      const s = sound.state();
      if (s !== lastSound) { el.sound.innerHTML = s === 'on' ? ICON.on : ICON.off; lastSound = s; }
    },
  };
}
