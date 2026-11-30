// Sound made in code with the Web Audio API: the engine, tyres on asphalt, wind, the city's hum, cars
// passing close, and now and then a distant horn. Browsers hold sound until the first click or key.

function noiseBuffer(ctx, seconds = 4, colour = 'pink') {
  const len = Math.floor(ctx.sampleRate * seconds);
  const buf = ctx.createBuffer(2, len, ctx.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const d = buf.getChannelData(ch);
    let b0 = 0, b1 = 0, b2 = 0, last = 0;
    for (let i = 0; i < len; i++) {
      const w = Math.random() * 2 - 1;
      if (colour === 'brown') { last = (last + 0.02 * w) / 1.02; d[i] = last * 3.5; }
      else { b0 = 0.99765 * b0 + w * 0.099; b1 = 0.963 * b1 + w * 0.2965; b2 = 0.57 * b2 + w * 1.0526; d[i] = (b0 + b1 + b2 + w * 0.1848) * 0.2; }
    }
  }
  return buf;
}

export function createAudio() {
  let ctx = null, master = null, muted = false;
  const n = {};

  function build() {
    ctx = new AudioContext();
    master = ctx.createGain();
    master.gain.value = 0.9;
    const comp = ctx.createDynamicsCompressor();
    master.connect(comp).connect(ctx.destination);
    const pink = noiseBuffer(ctx, 5, 'pink');
    const brown = noiseBuffer(ctx, 5, 'brown');
    const loop = (buf) => { const s = ctx.createBufferSource(); s.buffer = buf; s.loop = true; s.start(); return s; };

    // engine: two detuned saws and a sub, low-passed, pitch from the gear
    n.engGain = ctx.createGain(); n.engGain.gain.value = 0.0;
    n.engFilter = ctx.createBiquadFilter(); n.engFilter.type = 'lowpass'; n.engFilter.frequency.value = 380; n.engFilter.Q.value = 2;
    n.oscs = [['sawtooth', 1], ['sawtooth', 1.006], ['sine', 0.5]].map(([type, mul]) => {
      const o = ctx.createOscillator(); o.type = type; o.start();
      const g = ctx.createGain(); g.gain.value = type === 'sine' ? 0.6 : 0.25;
      o.connect(g).connect(n.engFilter);
      return { o, mul };
    });
    n.engFilter.connect(n.engGain).connect(master);

    // tyres: brown noise through a low-pass that opens with speed
    n.tyre = ctx.createGain(); n.tyre.gain.value = 0;
    n.tyreF = ctx.createBiquadFilter(); n.tyreF.type = 'lowpass'; n.tyreF.frequency.value = 300;
    loop(brown).connect(n.tyreF).connect(n.tyre).connect(master);

    // wind over the body
    n.wind = ctx.createGain(); n.wind.gain.value = 0;
    n.windF = ctx.createBiquadFilter(); n.windF.type = 'bandpass'; n.windF.frequency.value = 900; n.windF.Q.value = 0.6;
    loop(pink).connect(n.windF).connect(n.wind).connect(master);

    // the city: a low band of distant traffic
    n.city = ctx.createGain(); n.city.gain.value = 0.05;
    const cityF = ctx.createBiquadFilter(); cityF.type = 'bandpass'; cityF.frequency.value = 260; cityF.Q.value = 0.5;
    loop(pink).connect(cityF).connect(n.city).connect(master);

    // passing cars: a noise swell whose filter sweeps as they go by
    n.pass = ctx.createGain(); n.pass.gain.value = 0;
    n.passF = ctx.createBiquadFilter(); n.passF.type = 'bandpass'; n.passF.frequency.value = 700; n.passF.Q.value = 0.9;
    loop(pink).connect(n.passF).connect(n.pass).connect(master);
    n.nextHorn = 6 + Math.random() * 10;

    // rain: a bright hiss of drops and a soft low wash; on the roof and glass when inside
    n.rain = ctx.createGain(); n.rain.gain.value = 0;
    n.rainF = ctx.createBiquadFilter(); n.rainF.type = 'highpass'; n.rainF.frequency.value = 1800;
    loop(pink).connect(n.rainF).connect(n.rain).connect(master);
    n.wash = ctx.createGain(); n.wash.gain.value = 0;
    const washF = ctx.createBiquadFilter(); washF.type = 'bandpass'; washF.frequency.value = 520; washF.Q.value = 0.4;
    loop(pink).connect(washF).connect(n.wash).connect(master);
    // tyres hiss on a wet road
    n.spray = ctx.createGain(); n.spray.gain.value = 0;
    const sprayF = ctx.createBiquadFilter(); sprayF.type = 'bandpass'; sprayF.frequency.value = 3200; sprayF.Q.value = 0.7;
    loop(pink).connect(sprayF).connect(n.spray).connect(master);
  }

  function horn() {
    const t = ctx.currentTime;
    const g = ctx.createGain();
    const pan = ctx.createStereoPanner();
    pan.pan.value = Math.random() * 1.6 - 0.8;
    const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 1400;
    const level = 0.025 + Math.random() * 0.03;
    const beeps = Math.random() < 0.5 ? 1 : 2;
    for (const hz of [Math.random() < 0.5 ? 392 : 415, 494]) {
      const o = ctx.createOscillator(); o.type = 'square'; o.frequency.value = hz;
      o.connect(g); o.start(t); o.stop(t + beeps * 0.42);
    }
    g.gain.setValueAtTime(0, t);
    for (let b = 0; b < beeps; b++) {
      g.gain.setTargetAtTime(level, t + b * 0.42, 0.01);
      g.gain.setTargetAtTime(0, t + b * 0.42 + 0.22 + Math.random() * 0.1, 0.03);
    }
    g.connect(f).connect(pan).connect(master);
  }

  let gearRpm = 0;
  return {
    start() {
      if (!ctx) build();
      if (ctx.state !== 'running') ctx.resume();
    },
    toggleMute() {
      muted = !muted;
      if (master) master.gain.setTargetAtTime(muted ? 0 : 0.9, ctx.currentTime, 0.1);
      return muted;
    },
    state() {
      if (!ctx) return 'waiting';
      if (muted) return 'off';
      return ctx.state === 'running' ? 'on' : 'waiting';
    },
    /** speed m/s; inside: driver's seat; passing: nearest car distance and closing speed. */
    update(dt, { speed, inside, passing, throttle, rain = 0, wet = 0 }) {
      if (!ctx || ctx.state !== 'running') return;
      const t = ctx.currentTime;
      const kmh = speed * 3.6;
      // a simple automatic gearbox: rpm rises through each gear and drops on the change
      const gears = [0, 18, 34, 52, 72, 95, 200];
      let g = 1;
      while (g < gears.length - 1 && kmh > gears[g]) g++;
      const within = (kmh - gears[g - 1]) / (gears[g] - gears[g - 1]);
      const rpm = 850 + within * 2400 + (throttle > 0 ? 300 : 0);
      gearRpm += (rpm - gearRpm) * Math.min(1, dt * 6);
      const fund = gearRpm / 60 * 2;       // four-cylinder firing frequency
      for (const { o, mul } of n.oscs) o.frequency.setTargetAtTime(fund * mul, t, 0.05);
      n.engFilter.frequency.setTargetAtTime(240 + gearRpm * 0.12, t, 0.1);
      const near = inside ? 1 : 0.45;
      n.engGain.gain.setTargetAtTime((0.05 + throttle * 0.03) * near, t, 0.2);
      n.tyre.gain.setTargetAtTime(Math.min(0.32, speed * 0.012) * (inside ? 0.9 : 0.6), t, 0.2);
      n.tyreF.frequency.setTargetAtTime(160 + speed * 22, t, 0.2);
      n.wind.gain.setTargetAtTime(Math.max(0, speed - 8) * 0.004 * (inside ? 0.5 : 1), t, 0.3);
      const close = passing ? Math.max(0, 1 - passing.distance / 22) : 0;
      n.pass.gain.setTargetAtTime(close * close * 0.35, t, 0.08);
      n.passF.frequency.setTargetAtTime(500 + close * 900, t, 0.08);
      n.rain.gain.setTargetAtTime(rain * (inside ? 0.16 : 0.1), t, 0.5);
      n.rainF.frequency.setTargetAtTime(inside ? 900 : 1800, t, 0.3);
      n.wash.gain.setTargetAtTime(rain * 0.07, t, 0.5);
      n.spray.gain.setTargetAtTime(wet * Math.min(1, speed / 20) * (inside ? 0.05 : 0.09) + wet * close * 0.12, t, 0.15);
      n.nextHorn -= dt;
      if (n.nextHorn <= 0) { horn(); n.nextHorn = 9 + Math.random() * 22; }
    },
  };
}
