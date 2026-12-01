// The endless drive: wires the city, the renderer, the cars, the cameras and the sound together.
import * as THREE from 'three/webgpu';
import { createRenderer, createPipeline, pixelRatioFor } from './render/pipeline.js';
import { chooseQuality, switchQuality, ORDER, PRESETS } from './render/quality.js';
import { createNoiseTextures } from './render/noise-textures.js';
import { createAtmosphere } from './render/atmosphere.js';
import { createLighting } from './render/lighting.js';
import { createTimeOfDay } from './render/timeofday.js';
import { createWeather, chooseWeather, WEATHER_ORDER } from './render/weather.js';
import { createRain } from './render/rain.js';
import { createOrigin } from './render/origin.js';
import { LAYER } from './render/globals.js';
import { createWorld } from './world/world.js';
import { START_Z } from './world/config.js';
import { createCity } from './city/index.js';
import { createTraffic } from './vehicles/traffic.js';
import { createPeople } from './people/people.js';
import * as signals from './world/signals.js';
const { signalTime } = signals;
import { createMirrors } from './vehicles/mirrors.js';
import { createDirector, SHOTS } from './camera/director.js';
import { createAudio } from './audio/audio.js';
import { createHud } from './ui/hud.js';
import { createControls } from './ui/controls.js';
import { clamp } from './core/math.js';

const params = new URLSearchParams(location.search);
const HUD = params.get('hud') !== '0';
const MAX_SPEED = 33;          // ~120 km/h
const CRUISE = 15;             // ~54 km/h
const log = (...a) => console.log('[city]', ...a);
const WEATHER_LABEL = { auto: 'Auto (rain some evenings)', clear: 'Clear', rain: 'Rain' };
const quality = chooseQuality(params);

const loaderEl = document.getElementById('loader');
const setStage = (text, frac) => {
  loaderEl.querySelector('.stage').textContent = text;
  if (frac !== undefined) loaderEl.querySelector('.bar i').style.width = `${Math.round(frac * 100)}%`;
};
let readyResolve, readyReject;
window.__city = { ready: new Promise((a, b) => { readyResolve = a; readyReject = b; }) };
const nextFrame = () => new Promise((r) => requestAnimationFrame(() => r()));

async function boot() {
  const started = performance.now();
  setStage('Starting the engine', 0.05);
  const renderer = await createRenderer({ trackTimestamp: params.has('perf') });
  const canvas = renderer.domElement;
  document.body.appendChild(canvas);
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(45, innerWidth / innerHeight, 0.3, 9000);
  camera.layers.enable(LAYER.NO_REFLECT);
  let resScale = 1;
  const resize = () => {
    renderer.setPixelRatio(pixelRatioFor(innerWidth, innerHeight, quality, resScale));
    renderer.setSize(innerWidth, innerHeight);
    camera.aspect = innerWidth / innerHeight;
    camera.updateProjectionMatrix();
  };
  resize();

  await nextFrame();
  setStage('Painting the sky', 0.12);
  const textures = createNoiseTextures();
  const atmosphere = createAtmosphere({ renderer, scene, textures });
  const lighting = createLighting({ scene, camera, renderer, atmosphere, shadowSize: quality.shadowSize });
  const post = createPipeline({ renderer, scene, camera, quality });
  addEventListener('resize', () => { resize(); lighting.cameraChanged(); });

  const tod = createTimeOfDay({ start: params.has('time') ? Number(params.get('time')) : 0.08, speed: params.has('dayspeed') ? Number(params.get('dayspeed')) : 1 });
  const weather = createWeather({ mode: chooseWeather(params), atmosphere });
  weather.settle(tod.t);
  let sky = tod.params;
  const applySky = () => {
    sky = weather.apply(tod.params);
    atmosphere.apply(sky);
    // City air: hazier at distance than open country, with little valley mist.
    const u = atmosphere.uniforms;
    u.fogDensity.value *= 1.9;
    u.valleyDensity.value *= 0.35;
    u.valleyBase.value = -20;
    lighting.apply(sky);
  };
  applySky();

  setStage('Laying out the city', 0.2);
  const world = createWorld();
  const { road, layout } = world;
  const origin = createOrigin();
  const city = createCity({ scene, origin, world, atmosphere, textures, quality });
  const traffic = createTraffic({ scene, world, origin, atmosphere, density: quality.traffic });
  const mirrors = createMirrors({ renderer, scene, mrt: post.scenePass.getMRT() });
  traffic.hero.add(mirrors.group);
  const people = createPeople({ scene, world, origin, atmosphere, camera, density: quality.people });
  const director = createDirector({ camera, world });
  const rain = createRain({ scene, atmosphere, count: quality.rain });
  city.materials.ssrOn.value = post.ssrOn ? 1 : 0;
  const audio = createAudio();

  const state = { s: road.sOfZ(START_Z), speed: CRUISE, cruise: CRUISE, time: 0, timeScale: 1, throttle: 0, lastFov: 0, fade: 0, fading: false, envRain: 0 };
  let controls = null;

  function heroAt() {
    const z = road.zOfS(state.s);
    origin.update(z);
    return z;
  }

  // a fixed look at the hero from any angle, for inspecting models (compose({ orbit: { yaw, dist, h, look } }))
  const orbitTrue = new THREE.Vector3();
  function orbitCamera(h, o) {
    const a = h.heading + (o.yaw ?? 0);
    const tx = h.x + (o.tx ?? 0), tz = h.z + (o.tz ?? 0);
    orbitTrue.set(tx + Math.sin(a) * o.dist, o.h ?? 1.2, tz + Math.cos(a) * o.dist);
    camera.position.set(orbitTrue.x, orbitTrue.y, orbitTrue.z - origin.z);
    camera.fov = o.fov ?? 40;
    camera.updateProjectionMatrix();
    camera.lookAt(tx, o.look ?? 0.7, tz - origin.z);
    return orbitTrue;
  }
  const fadeEl = document.getElementById('fade');
  function step(dt) {
    state.time += dt;
    const throttle = controls?.throttle ?? 0;
    state.throttle = throttle;
    if (throttle) state.cruise = clamp(state.cruise + throttle * 4 * dt, 0, MAX_SPEED);
    signalTime.value = state.time;
    state.speed = traffic.driveHero(dt, state.s, state.speed, state.cruise);
    state.s += state.speed * dt;
    const z = heroAt();
    traffic.update(dt, state.s, state.speed, state.time, state.cruise);
    people.update(dt, state.s);
    const h = traffic.heroState;
    let camTrue = director.frame(h, dt, origin.z);
    if (state.orbit) camTrue = orbitCamera(h, state.orbit);
    traffic.setCabin(director.id === 'cockpit');
    post.holdAO(director.id === 'cockpit');
    if (Math.abs(camera.fov - state.lastFov) > 0.05) { lighting.cameraChanged(); state.lastFov = camera.fov; }

    city.setFocus(z);
    city.update(1);
    city.follow(camTrue);

    tod.update(dt);
    weather.update(dt, tod.t);
    rain.update(weather.rain, director.id === 'cockpit' ? 0.5 : 1);
    post.setWet(weather.wet);
    if (Math.abs(weather.rain - state.envRain) > 0.06) { state.envDirty = true; state.envRain = weather.rain; }
    // After night has held a while, fade through black into a new golden hour.
    if (tod.wantsNewDay && !state.fading) {
      state.fading = true;
      fadeEl.classList.add('on');
      setTimeout(() => { tod.newDay(); weather.newDay(); weather.settle(tod.t); state.envDirty = true; fadeEl.classList.remove('on'); state.fading = false; }, 1600);
    }
    applySky();
    renderer.toneMappingExposure = sky.exposure * 1.12 * (director.id === 'cockpit' ? 1.08 : 1);
    atmosphere.follow(camTrue, camera, canvas.height);
    atmosphere.update(dt, tod.params, state.envDirty);
    state.envDirty = false;
    audio.update(dt, {
      speed: state.speed, inside: director.id === 'cockpit', throttle: Math.max(0, throttle),
      passing: traffic.nearest(camTrue.x, camTrue.z), rain: weather.rain, wet: weather.wet,
    });
  }

  function render() {
    lighting.beforeRender();
    mirrors.render(director.id === 'cockpit' && params.get('mirrors') !== '0');
    post.render();
  }

  // ---- load the world around the start
  async function waitForCity(z, behind = 300, ahead = Math.min(1400, quality.ahead - 120)) {
    city.setFocus(z);
    let total = 0;
    while (!city.isReady(z, behind, ahead)) {
      city.update(3);
      total++;
      if (total % 3 === 0) { setStage('Raising the towers', 0.25 + Math.min(0.5, total / 60)); await nextFrame(); }
    }
  }
  const z0 = heroAt();
  traffic.reset(state.s, state.speed, state.cruise);
  people.reset(state.s);
  await waitForCity(z0);
  director.start({ ...traffic.heroState, s: state.s, speed: state.speed }, params.get('cam') && SHOTS.includes(params.get('cam')) ? params.get('cam') : 'drone');
  state.envDirty = true;
  step(0);
  setStage('Compiling shaders', 0.85);
  await nextFrame();
  await post.scenePass.compileAsync?.(renderer);
  atmosphere.refreshEnvironment();
  render();
  await renderer.backend.device.queue.onSubmittedWorkDone();
  log(`ready in ${(performance.now() - started).toFixed(0)} ms, ${city.chunkCount} chunks`);

  // ---- HUD and controls
  const hud = createHud({
    enabled: HUD,
    onPhoto: () => hud.togglePhoto(),
    read: () => {
      const z = road.zOfS(state.s);
      const next = layout.nextStreet(z);
      return { t: tod.t, rain: weather.rain, speed: state.speed, district: layout.districtAt(z).name, nextStreet: next === null ? null : next - z };
    },
    quality: { current: () => quality, order: ORDER, presets: PRESETS, pick: (id) => switchQuality(id) },
    weather: { current: () => weather.mode, order: WEATHER_ORDER, pick: (id) => setWeather(id) },
    sound: { state: () => audio.state(), toggle: () => { const was = audio.state(); audio.start(); if (was !== 'waiting') audio.toggleMute(); } },
  });
  function setWeather(id) {
    weather.setMode(id);
    hud.flash(`Weather · ${WEATHER_LABEL[id]}`);
    hud.syncWeather();
  }
  director.on('cut', (id) => { hud.shot(id); state.envDirty = state.envDirty; });
  const heroNow = () => traffic.heroState;
  controls = createControls({
    element: canvas,
    onGesture: () => audio.start(),
    onSelect: (i) => { director.select(heroNow(), SHOTS[i]); },
    onCockpit: () => director.select(heroNow(), director.id === 'cockpit' ? 'chase' : 'cockpit'),
    onDirector: () => { director.setDirector(heroNow(), !director.director); document.body.classList.toggle('director', director.director); hud.setDirector(director.director); },
    onMute: () => audio.toggleMute(),
    onLook: (dx, dy) => director.addLook(dx, dy),
    onPhoto: () => hud.togglePhoto(),
    onLeavePhoto: () => hud.setPhoto(false),
    isPhoto: () => hud.photo,
    onHelp: () => hud.flash('1–7 cameras · C driver · D director · W/S speed · R weather · Q graphics · H photo · M sound · drag to look', 6000),
    onWeather: () => setWeather(WEATHER_ORDER[(WEATHER_ORDER.indexOf(weather.mode) + 1) % WEATHER_ORDER.length]),
    onQuality: () => switchQuality(ORDER[(ORDER.indexOf(quality.id) + 1) % ORDER.length]),
  });

  // ---- main loop
  let last = performance.now();
  const recent = [];
  function loop() {
    const now = performance.now();
    const interval = now - last;
    last = now;
    const dt = Math.min(interval / 1000, 1 / 20);
    step(dt * state.timeScale);
    render();
    hud.update(now);
    recent.push(interval);
    if (recent.length > 120) recent.shift();
    autoTune(now);
  }

  // Auto quality: after things settle, if the median frame takes longer than ~18 ms, step the resolution
  // down (to 70 % at most), then give up the ambient occlusion.
  let tuneAt = performance.now() + 5000;
  function autoTune(now) {
    if (!quality.auto || now < tuneAt || recent.length < 90) return;
    tuneAt = now + 3000;
    const sorted = [...recent].sort((a, b) => a - b);
    const median = sorted[Math.floor(sorted.length / 2)];
    if (median <= 18) return;
    if (resScale > 0.75) { resScale = Math.max(0.7, resScale - 0.1); resize(); log(`auto: resolution ${Math.round(resScale * 100)}%`); }
    else if (post.aoOn) { post.setAO(false); log('auto: ambient occlusion off'); }
    recent.length = 0;
  }

  Object.assign(window.__city, {
    /** Jump to a moment for screenshots: { time, shot, s, at } (at = seconds to run after composing). */
    async compose({ time = null, shot = 'chase', s = null, at = 1.5, side, weather: w = null, orbit = null } = {}) {
      state.orbit = orbit;
      if (time !== null) tod.set(time);
      if (w) { weather.setMode(w); weather.settle(tod.t); }
      if (s !== null) state.s = s;
      const z = heroAt();
      traffic.reset(state.s, state.speed, state.cruise);
      people.reset(state.s);
      await waitForCity(z);
      director.start(traffic.heroState, shot, side !== undefined ? { side } : {});
      state.envDirty = true;
      for (let t = 0; t < at; t += 1 / 30) step(1 / 30);
      if (time !== null) { tod.set(time); if (w) weather.settle(tod.t); state.envDirty = true; step(0); }
      await waitForCity(road.zOfS(state.s));
      state.timeScale = 0;
      step(0);
      await nextFrame(); await nextFrame();
      return { s: state.s, shot: director.id };
    },
    resume() { state.timeScale = 1; },
    setDirector(on) { if (director.director !== on) controls && director.setDirector(heroNow(), on); },
    quality: () => ({ id: quality.id, ao: post.aoOn, resScale, pixelRatio: renderer.getPixelRatio() }),
    info: () => ({ rain: weather.rain, wet: weather.wet, s: state.s, z: road.zOfS(state.s), speed: state.speed, tod: tod.t, shot: director.id, district: layout.districtAt(road.zOfS(state.s)).kind }),
    stats: () => ({
      fps: Math.round(1000 / (recent.reduce((a, b) => a + b, 0) / Math.max(1, recent.length))),
      drawCalls: renderer.info.render.drawCalls, triangles: renderer.info.render.triangles, chunks: city.chunkCount,
    }),
    layout, road, renderer, scene, camera, tod, traffic, director, signals,
  });

  renderer.setAnimationLoop(loop);
  await nextFrame();
  canvas.classList.add('shown');
  loaderEl.classList.add('gone');
  hud.show();
  readyResolve({ ms: Math.round(performance.now() - started) });
  if (params.get('director') === '1') controls && (director.setDirector(heroNow(), true), document.body.classList.add('director'), hud.setDirector(true));
}

boot().catch((error) => {
  console.error(error);
  readyReject(error);
  loaderEl.querySelector('.stage').textContent = '';
  const box = document.getElementById('failure');
  box.querySelector('p').textContent = `${error.message} Use a current Chrome or Edge with hardware acceleration switched on.`;
  box.style.display = 'grid';
});
