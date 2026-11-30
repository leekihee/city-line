// A small, quiet HUD for manual mode: the clock and sky, the district and the next junction, the speed,
// two buttons (photo mode, sound) and the camera's name as it changes. Hidden in director mode.
import { SHOT_NAMES } from '../camera/director.js';

const ICON = {
  photo: '<svg viewBox="0 0 24 24"><rect x="3" y="7" width="18" height="13" rx="2"/><circle cx="12" cy="13.5" r="3.6"/><path d="M8.5 7l1.6-2.5h3.8L15.5 7"/></svg>',
  on: '<svg viewBox="0 0 24 24"><path d="M4 9.5h4l5-4v13l-5-4H4z"/><path d="M16.5 9a4 4 0 010 6M18.8 6.5a7.5 7.5 0 010 11"/></svg>',
  off: '<svg viewBox="0 0 24 24"><path d="M4 9.5h4l5-4v13l-5-4H4z"/><path d="M17 9.5l4 5M21 9.5l-4 5"/></svg>',
};

function clock(t) {
  // golden hour 17:05 → blue hour about 18:35
  const minutes = 17 * 60 + 5 + t * 90;
  const h = Math.floor(minutes / 60), m = Math.floor(minutes % 60);
  return `${h}:${String(m).padStart(2, '0')}`;
}
function sky(t) {
  if (t < 0.3) return 'Golden hour · clear';
  if (t < 0.5) return 'Sunset · high cloud';
  if (t < 0.72) return 'Dusk · city lights';
  return 'Blue hour · night';
}

export function createHud({ enabled, read, onPhoto, sound }) {
  const root = document.createElement('div');
  root.id = 'hud';
  root.innerHTML = `
    <section class="tl"><div class="time">--:--</div><div class="rule"></div><div class="sky"></div></section>
    <section class="tr"><div class="caps">Now passing</div><div class="name"></div><div class="next"></div></section>
    <section class="br"><div class="kmh">0</div><div class="unit">km/h</div><div class="gauge"><i></i></div></section>
    <nav class="bl"><button class="photo" data-tip="Photo mode (H)">${ICON.photo}</button><button class="sound" data-tip="Sound (M)">${ICON.off}</button></nav>
    <div class="label"></div>`;
  document.body.appendChild(root);
  const $ = (s) => root.querySelector(s);
  const el = { time: $('.time'), sky: $('.sky'), name: $('.name'), next: $('.next'), kmh: $('.kmh'), gauge: $('.gauge i'), label: $('.label'), sound: $('.sound') };
  $('.photo').addEventListener('click', (e) => { e.stopPropagation(); onPhoto(); });
  el.sound.addEventListener('click', (e) => { e.stopPropagation(); sound.toggle(); });

  let photo = false, visible = false, labelUntil = 0, lastSound = '';
  return {
    get photo() { return photo; },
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
      el.sky.textContent = sky(r.t);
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
