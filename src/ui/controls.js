// Keys, mouse look and the first-gesture hook that unlocks sound.
export function createControls({ element, onGesture, onSelect, onCockpit, onDirector, onMute, onLook, onPhoto, onLeavePhoto, isPhoto, onHelp, onQuality, onWeather }) {
  const keys = new Set();
  let dragging = false, lx = 0, ly = 0;
  const gesture = () => onGesture();
  addEventListener('pointerdown', gesture);
  addEventListener('keydown', (e) => {
    gesture();
    if (e.repeat && !['KeyW', 'KeyS', 'ArrowUp', 'ArrowDown'].includes(e.code)) return;
    keys.add(e.code);
    if (isPhoto() && (e.code === 'Escape' || e.code === 'KeyH')) { onLeavePhoto(); return; }
    if (/^Digit[1-7]$/.test(e.code)) onSelect(Number(e.code.slice(5)) - 1);
    else if (e.code === 'KeyC') onCockpit();
    else if (e.code === 'KeyD') onDirector();
    else if (e.code === 'KeyM') onMute();
    else if (e.code === 'KeyH') onPhoto();
    else if (e.code === 'KeyQ') onQuality();
    else if (e.code === 'KeyR') onWeather();
    else if (e.code === 'Slash' || e.key === '?') onHelp();
  });
  addEventListener('keyup', (e) => keys.delete(e.code));
  element.addEventListener('pointerdown', (e) => {
    if (isPhoto()) { onLeavePhoto(); return; }
    dragging = true; lx = e.clientX; ly = e.clientY;
    element.setPointerCapture(e.pointerId);
  });
  element.addEventListener('pointermove', (e) => {
    if (!dragging) return;
    onLook(e.clientX - lx, e.clientY - ly);
    lx = e.clientX; ly = e.clientY;
  });
  element.addEventListener('pointerup', () => { dragging = false; });
  return {
    get throttle() {
      return (keys.has('KeyW') || keys.has('ArrowUp') ? 1 : 0) - (keys.has('KeyS') || keys.has('ArrowDown') ? 1 : 0);
    },
  };
}
