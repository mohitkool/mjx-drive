'use strict';

const SERVICE_UUID = '0000ae30-0000-1000-8000-00805f9b34fb';
const WRITE_UUID = '0000ae01-0000-1000-8000-00805f9b34fb';
const NOTIFY_UUID = '0000ae02-0000-1000-8000-00805f9b34fb';

function frame(opcode, param) {
  const sum = (0x54 + 0x43 + opcode + param) & 0xff;
  return new Uint8Array([0x54, 0x43, opcode, param, sum]);
}

const COMMANDS = {
  stop: frame(0x10, 0x00),
  forward: frame(0x10, 0x10),
  backward: frame(0x10, 0x20),
  left: frame(0x10, 0x01),
  right: frame(0x10, 0x02),
  lf: frame(0x10, 0x11),
  rf: frame(0x10, 0x12),
  lb: frame(0x10, 0x21),
  rb: frame(0x10, 0x22),
  speed1: frame(0x20, 0x00),
  speed2: frame(0x20, 0x01),
  speed3: frame(0x20, 0x02),
  swingOff: frame(0x30, 0x00),
  swingOn: frame(0x30, 0x01),
  parkOff: frame(0x40, 0x00),
  parkOn: frame(0x40, 0x01),
  musicOn: frame(0x51, 0x00),
  musicOff: frame(0x51, 0x01),
  musicPrev: frame(0x51, 0x02),
  musicNext: frame(0x51, 0x03),
  volDown: frame(0x52, 0x80),
  volUp: frame(0x52, 0x81),
  horn: frame(0x53, 0x01),
  lightOff: frame(0x60, 0x00),
  lightOn: frame(0x60, 0x01),
  lightFlash: frame(0x60, 0x02),
};

const state = {
  device: null,
  writeChar: null,
  timer: null,
  throttle: 0,
  steer: 0,
  angle: 0,
  speedLevel: 1,
  draggingWheel: false,
  dragStartPointer: 0,
  dragStartAngle: 0,
  lightMode: 0,
  weatherMode: 0, // 0: sunny, 1: rain, 2: snow, 3: night
  soundOn: true,
  swingOn: false,
  musicOn: false,
  parkOn: false,
  roadOffset: 0,
  rpm: 0,
  kmh: 0,
  driveMs: 0,
  lastTick: performance.now(),
};

const els = {
  connDot: document.getElementById('connDot'),
  statusBadge: document.getElementById('statusBadge'),
  connectBtn: document.getElementById('connectBtn'),
  disconnectBtn: document.getElementById('disconnectBtn'),
  weatherBtn: document.getElementById('weatherBtn'),
  soundBtn: document.getElementById('soundBtn'),
  logToggleBtn: document.getElementById('logToggleBtn'),
  logDrawer: document.getElementById('logDrawer'),
  wheelWrap: document.getElementById('wheelWrap'),
  steeringWheel: document.getElementById('steeringWheel'),
  steerHud: document.getElementById('steerHud'),
  speedHud: document.getElementById('speedHud'),
  modeCycleBtn: document.getElementById('modeCycleBtn'),
  modeNum: document.getElementById('modeNum'),
  motionBadge: document.getElementById('motionBadge'),
  gearIndicator: document.getElementById('gearIndicator'),
  kmhText: document.getElementById('kmhText'),
  driveTime: document.getElementById('driveTime'),
  headlightGlow: document.getElementById('headlightGlow'),
  lightImg: document.getElementById('lightImg'),
  lightLbl: document.getElementById('lightLbl'),
  eqBars: document.getElementById('eqBars'),
  musicLbl: document.getElementById('musicLbl'),
  parkLbl: document.getElementById('parkLbl'),
  speedoNeedle: document.getElementById('speedoNeedle'),
  canvas: document.getElementById('roadCanvas'),
  logOutput: document.getElementById('logOutput'),
};
const ctx = els.canvas.getContext('2d');

function log(msg) {
  els.logOutput.textContent += `[${new Date().toLocaleTimeString()}] ${msg}\n`;
  els.logOutput.scrollTop = els.logOutput.scrollHeight;
}

function setConnected(ok, text) {
  els.statusBadge.textContent = text;
  els.statusBadge.className = `badge ${ok ? 'on' : 'off'}`;
  els.connDot.className = ok ? 'dot on' : 'dot';
  els.connectBtn.disabled = ok;
  els.disconnectBtn.disabled = !ok;
}

function toHex(bytes) {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join(' ');
}

function speedCmdKey(level = state.speedLevel) {
  return `speed${Math.max(1, Math.min(3, level))}`;
}

let burstTimers = [];
let driveStartTimer = null;

function clearPendingTimers() {
  if (driveStartTimer) {
    clearTimeout(driveStartTimer);
    driveStartTimer = null;
  }
  burstTimers.forEach((id) => clearTimeout(id));
  burstTimers = [];
}

function sendBurst(bytes, label) {
  burstTimers.forEach((id) => clearTimeout(id));
  burstTimers = [];
  log(`TX: ${toHex(bytes)} (${label})`);
  tx(bytes);
  burstTimers.push(setTimeout(() => tx(bytes), 65));
  burstTimers.push(setTimeout(() => tx(bytes), 130));
}

function sendSpeedBurst(level = state.speedLevel, reason = 'speed') {
  const key = speedCmdKey(level);
  sendBurst(COMMANDS[key], `${key} - ${reason}`);
}

async function tx(bytes, label = '') {
  if (label) log(`TX: ${toHex(bytes)} (${label})`);
  if (window.AndroidBle) {
    window.AndroidBle.sendBytes(Array.from(bytes).join(','));
    return;
  }
  if (!state.writeChar || !state.device?.gatt.connected) return;
  try {
    await state.writeChar.writeValueWithoutResponse(bytes);
  } catch (err) {
    log(`TX error: ${err.message}`);
  }
}

function currentDriveKey() {
  if (state.parkOn) return 'stop';
  if (state.throttle > 0) {
    if (state.steer < 0) return 'lf';
    if (state.steer > 0) return 'rf';
    return 'forward';
  }
  if (state.throttle < 0) {
    if (state.steer < 0) return 'lb';
    if (state.steer > 0) return 'rb';
    return 'backward';
  }
  if (state.steer < 0) return 'left';
  if (state.steer > 0) return 'right';
  return 'stop';
}

function syncDriveLoop() {
  const key = currentDriveKey();
  const labels = {
    stop: 'N', forward: 'D', backward: 'R',
    left: 'L', right: 'R', lf: 'D-L', rf: 'D-R', lb: 'R-L', rb: 'R-R',
  };
  els.gearIndicator.textContent = state.parkOn ? 'P' : labels[key];
  els.motionBadge.textContent = state.parkOn ? 'PARKED' : (key === 'stop' ? 'IDLE' : key.toUpperCase());

  if (key === 'stop') {
    clearPendingTimers();
    if (state.timer) {
      clearInterval(state.timer);
      state.timer = null;
    }
    // 3x STOP burst (after cancelling all pending timers) prevents single NO_RESPONSE drop.
    sendBurst(COMMANDS.stop, 'stop');
    return;
  }

  // Exact master drive loop: send drive command immediately with zero delayed timeout.
  clearPendingTimers();
  tx(COMMANDS[key]);
  if (!state.timer) {
    state.timer = setInterval(() => {
      const k = currentDriveKey();
      if (k !== 'stop') tx(COMMANDS[k]);
    }, 100);
  }
}

function setSteerAngle(deg) {
  const clamped = Math.max(-90, Math.min(90, deg));
  state.angle = clamped;
  els.steeringWheel.style.transform = `rotate(${clamped}deg)`;
  els.steerHud.textContent = `${Math.round(clamped)}°`;
  const nextSteer = clamped < -18 ? -1 : clamped > 18 ? 1 : 0;
  if (nextSteer !== state.steer) {
    state.steer = nextSteer;
    syncDriveLoop();
  }
}

function pointerAngle(ev) {
  const rect = els.wheelWrap.getBoundingClientRect();
  const cx = rect.left + rect.width / 2;
  const cy = rect.top + rect.height / 2;
  let deg = Math.atan2(ev.clientX - cx, -(ev.clientY - cy)) * (180 / Math.PI);
  if (deg > 180) deg -= 360;
  return deg;
}

els.wheelWrap.addEventListener('pointerdown', (e) => {
  if (e.target.closest('.wheel-horn')) return;
  e.preventDefault();
  state.draggingWheel = true;
  state.dragStartPointer = pointerAngle(e);
  state.dragStartAngle = state.angle;
  els.wheelWrap.setPointerCapture(e.pointerId);
});
els.wheelWrap.addEventListener('pointermove', (e) => {
  if (!state.draggingWheel) return;
  const delta = ((pointerAngle(e) - state.dragStartPointer + 540) % 360) - 180;
  setSteerAngle(state.dragStartAngle + delta);
});
const releaseWheel = () => {
  if (!state.draggingWheel) return;
  state.draggingWheel = false;
  setSteerAngle(0);
};
els.wheelWrap.addEventListener('pointerup', releaseWheel);
els.wheelWrap.addEventListener('pointercancel', releaseWheel);

let wheelIdleTimer = null;
els.wheelWrap.addEventListener('wheel', (e) => {
  e.preventDefault();
  const step = e.deltaY < 0 ? 22 : -22; // up -> right, down -> left
  setSteerAngle(state.angle + step);
  clearTimeout(wheelIdleTimer);
  wheelIdleTimer = setTimeout(() => setSteerAngle(0), 550);
}, { passive: false });

let activePedalPointerId = null;

function forceReleasePedals() {
  activePedalPointerId = null;
  document.querySelectorAll('.pedal-btn.active').forEach((b) => b.classList.remove('active'));
  if (state.throttle !== 0 || state.timer) {
    state.throttle = 0;
    clearPendingTimers();
    syncDriveLoop();
  }
}

document.querySelectorAll('.pedal-btn').forEach((btn) => {
  const dir = btn.dataset.cmd === 'forward' ? 1 : -1;
  btn.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    activePedalPointerId = e.pointerId;
    try { btn.setPointerCapture(e.pointerId); } catch {}
    btn.classList.add('active');
    state.throttle = dir;
    syncDriveLoop();
  });
  const release = (e) => {
    if (e && activePedalPointerId !== null && e.pointerId !== activePedalPointerId) return;
    activePedalPointerId = null;
    btn.classList.remove('active');
    if (state.throttle === dir) {
      state.throttle = 0;
      syncDriveLoop();
    }
  };
  btn.addEventListener('pointerup', release);
  btn.addEventListener('pointercancel', release);
  btn.addEventListener('pointerleave', release);
  btn.addEventListener('lostpointercapture', release);
});

window.addEventListener('pointerup', (e) => {
  if (activePedalPointerId !== null && e.pointerId === activePedalPointerId) forceReleasePedals();
});
window.addEventListener('pointercancel', (e) => {
  if (activePedalPointerId !== null && e.pointerId === activePedalPointerId) forceReleasePedals();
});
window.addEventListener('blur', forceReleasePedals);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) forceReleasePedals();
});

if (els.modeCycleBtn) {
  els.modeCycleBtn.addEventListener('click', () => {
    state.speedLevel = (state.speedLevel % 3) + 1;
    els.modeCycleBtn.className = `console-mode mode-${state.speedLevel}`;
    if (els.modeNum) els.modeNum.textContent = String(state.speedLevel);
    if (els.speedHud) els.speedHud.textContent = `M${state.speedLevel}`;
    sendSpeedBurst(state.speedLevel, 'cycle');
  });
}

const stopBtn = document.getElementById('stopBtn');
if (stopBtn) {
  stopBtn.addEventListener('click', () => {
    activePedalPointerId = null;
    document.querySelectorAll('.pedal-btn.active').forEach((b) => b.classList.remove('active'));
    state.throttle = 0;
    setSteerAngle(0);
    clearPendingTimers();
    if (state.timer) {
      clearInterval(state.timer);
      state.timer = null;
    }
    sendBurst(COMMANDS.stop, 'stop-btn');
    els.gearIndicator.textContent = state.parkOn ? 'P' : 'N';
    els.motionBadge.textContent = state.parkOn ? 'PARKED' : 'IDLE';
  });
}

document.getElementById('lightBtn').addEventListener('click', (e) => {
  state.lightMode = (state.lightMode + 1) % 3;
  const modes = [
    ['OFF', COMMANDS.lightOff, '', 'light-off.png'],
    ['ON', COMMANDS.lightOn, 'on', 'light-on.png'],
    ['FLASH', COMMANDS.lightFlash, 'flash', 'light-on.png'],
  ];
  const [label, cmd, glow, imgSrc] = modes[state.lightMode];
  e.currentTarget.classList.toggle('active', state.lightMode > 0);
  if (els.lightLbl) els.lightLbl.textContent = label;
  els.lightImg.src = imgSrc;
  els.headlightGlow.className = `headlight-glow ${glow}`.trim();
  tx(cmd, `light-${label.toLowerCase()}`);
});

document.getElementById('musicBtn').addEventListener('click', (e) => {
  state.musicOn = !state.musicOn;
  e.currentTarget.classList.toggle('active', state.musicOn);
  els.musicLbl.textContent = state.musicOn ? 'ON' : 'OFF';
  els.eqBars.classList.toggle('on', state.musicOn);
  tx(state.musicOn ? COMMANDS.musicOn : COMMANDS.musicOff);
});

document.getElementById('parkBtn').addEventListener('click', (e) => {
  state.parkOn = !state.parkOn;
  els.parkLbl.textContent = state.parkOn ? 'ON' : 'OFF';
  e.currentTarget.classList.toggle('active', state.parkOn);
  if (state.parkOn) {
    state.throttle = 0;
    setSteerAngle(0);
    if (state.timer) { clearInterval(state.timer); state.timer = null; }
    sendBurst(COMMANDS.parkOn, 'parkOn');
    setTimeout(() => tx(COMMANDS.stop, 'stop'), 210);
  } else {
    sendBurst(COMMANDS.parkOff, 'parkOff');
  }
  syncDriveLoop();
});

document.getElementById('swingBtn').addEventListener('click', (e) => {
  state.swingOn = !state.swingOn;
  e.currentTarget.classList.toggle('active', state.swingOn);
  tx(state.swingOn ? COMMANDS.swingOn : COMMANDS.swingOff);
});

// --- Procedural Lamborghini V10 Car Audio (Web Audio API, 100% offline) ---
const audio = {
  ctx: null,
  oscSub: null,
  oscBankA: null,
  oscBankB: null,
  oscScream: null,
  screamGain: null,
  exhaustBody: null,
  engineFilter: null,
  engineGain: null,
  noiseBuf: null,
  rainGain: null,
  wasActive: false,
  unlocked: false,
};

function makeExhaustCurve(drive = 2.8) {
  const n = 256;
  const curve = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const x = (i * 2) / n - 1;
    curve[i] = Math.tanh(x * drive);
  }
  return curve;
}

function initAudio() {
  if (audio.ctx) return;
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return;
  const ac = new AC();

  const shaper = ac.createWaveShaper();
  shaper.curve = makeExhaustCurve(3.2);
  shaper.oversample = '2x';

  const exhaustBody = ac.createBiquadFilter();
  exhaustBody.type = 'peaking';
  exhaustBody.frequency.value = 520;
  exhaustBody.Q.value = 1.6;
  exhaustBody.gain.value = 7;

  const engineFilter = ac.createBiquadFilter();
  engineFilter.type = 'lowpass';
  engineFilter.frequency.value = 380;
  engineFilter.Q.value = 2.2;

  const engineGain = ac.createGain();
  engineGain.gain.value = 0;

  // V10 firing harmonic stack: sub crank + twin detuned 2.5x banks + 5x redline scream
  const oscSub = ac.createOscillator();
  oscSub.type = 'triangle';
  oscSub.frequency.value = 58;
  const subGain = ac.createGain();
  subGain.gain.value = 0.55;

  const oscBankA = ac.createOscillator();
  oscBankA.type = 'sawtooth';
  oscBankA.frequency.value = 145;
  const bankAGain = ac.createGain();
  bankAGain.gain.value = 0.42;

  const oscBankB = ac.createOscillator();
  oscBankB.type = 'sawtooth';
  oscBankB.frequency.value = 147;
  const bankBGain = ac.createGain();
  bankBGain.gain.value = 0.38;

  const oscScream = ac.createOscillator();
  oscScream.type = 'sawtooth';
  oscScream.frequency.value = 290;
  const screamGain = ac.createGain();
  screamGain.gain.value = 0.08;

  oscSub.connect(subGain).connect(shaper);
  oscBankA.connect(bankAGain).connect(shaper);
  oscBankB.connect(bankBGain).connect(shaper);
  oscScream.connect(screamGain).connect(shaper);
  shaper.connect(exhaustBody).connect(engineFilter).connect(engineGain).connect(ac.destination);

  oscSub.start();
  oscBankA.start();
  oscBankB.start();
  oscScream.start();

  // Filtered noise loop for ambient rain patter + overrun exhaust pops
  const bufSize = ac.sampleRate * 2;
  const noiseBuf = ac.createBuffer(1, bufSize, ac.sampleRate);
  const data = noiseBuf.getChannelData(0);
  for (let i = 0; i < bufSize; i++) data[i] = Math.random() * 2 - 1;
  const rainSrc = ac.createBufferSource();
  rainSrc.buffer = noiseBuf;
  rainSrc.loop = true;
  const rainFilter = ac.createBiquadFilter();
  rainFilter.type = 'bandpass';
  rainFilter.frequency.value = 1400;
  rainFilter.Q.value = 0.6;
  const rainGain = ac.createGain();
  rainGain.gain.value = 0;
  rainSrc.connect(rainFilter);
  rainFilter.connect(rainGain);
  rainGain.connect(ac.destination);
  rainSrc.start();

  audio.ctx = ac;
  audio.oscSub = oscSub;
  audio.oscBankA = oscBankA;
  audio.oscBankB = oscBankB;
  audio.oscScream = oscScream;
  audio.screamGain = screamGain;
  audio.exhaustBody = exhaustBody;
  audio.engineFilter = engineFilter;
  audio.engineGain = engineGain;
  audio.noiseBuf = noiseBuf;
  audio.rainGain = rainGain;
}

function playExhaustCrackle() {
  if (!state.soundOn || !audio.ctx || audio.ctx.state !== 'running' || !audio.noiseBuf) return;
  const ac = audio.ctx;
  [0, 0.09, 0.2].forEach((offset, idx) => {
    const start = ac.currentTime + offset;
    const src = ac.createBufferSource();
    src.buffer = audio.noiseBuf;
    const bp = ac.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 260 + idx * 110;
    bp.Q.value = 1.4;
    const g = ac.createGain();
    g.gain.setValueAtTime(0.001, start);
    g.gain.exponentialRampToValueAtTime(0.09 - idx * 0.02, start + 0.012);
    g.gain.exponentialRampToValueAtTime(0.001, start + 0.075);
    src.connect(bp).connect(g).connect(ac.destination);
    src.start(start, Math.random() * 0.8, 0.085);
  });
}

function unlockAudio() {
  if (!state.soundOn) return;
  initAudio();
  if (audio.ctx && audio.ctx.state === 'suspended') {
    audio.ctx.resume().then(() => { audio.unlocked = true; }).catch(() => {});
  } else if (audio.ctx) {
    audio.unlocked = true;
  }
}

function playHornTone() {
  if (!state.soundOn) return;
  unlockAudio();
  if (!audio.ctx) return;
  const ac = audio.ctx;
  const now = ac.currentTime;
  const g = ac.createGain();
  g.gain.setValueAtTime(0.001, now);
  g.gain.exponentialRampToValueAtTime(0.16, now + 0.02);
  g.gain.setValueAtTime(0.16, now + 0.24);
  g.gain.exponentialRampToValueAtTime(0.001, now + 0.34);
  g.connect(ac.destination);
  [410, 515].forEach((freq) => {
    const o = ac.createOscillator();
    o.type = 'sawtooth';
    o.frequency.value = freq;
    o.connect(g);
    o.start(now);
    o.stop(now + 0.36);
  });
}

function syncAudio(now) {
  if (!audio.ctx || !audio.engineGain) return;
  const t = audio.ctx.currentTime;
  if (!state.soundOn || audio.ctx.state !== 'running') {
    audio.engineGain.gain.setTargetAtTime(0, t, 0.08);
    audio.rainGain.gain.setTargetAtTime(0, t, 0.12);
    return;
  }
  const active = !state.parkOn && state.throttle !== 0;
  if (audio.wasActive && !active && state.kmh > 4) {
    playExhaustCrackle();
  }
  audio.wasActive = active;

  const ratio = Math.min(1, state.kmh / 36);
  const idleFlutter = Math.sin(now * 0.032) * 1.4;
  // Aggressive V10 rpm sweep (deep idle thump -> high-pitched metallic scream)
  const crankHz = 56 + ratio * 102 + (active ? 14 + state.speedLevel * 10 : idleFlutter);
  audio.oscSub.frequency.setTargetAtTime(crankHz, t, 0.05);
  audio.oscBankA.frequency.setTargetAtTime(crankHz * 2.5, t, 0.045);
  audio.oscBankB.frequency.setTargetAtTime(crankHz * 2.525, t, 0.045);
  audio.oscScream.frequency.setTargetAtTime(crankHz * 5.0, t, 0.04);
  audio.screamGain.gain.setTargetAtTime(active ? 0.16 + ratio * 0.28 : 0.04, t, 0.08);
  audio.exhaustBody.frequency.setTargetAtTime(420 + ratio * 980, t, 0.06);
  audio.engineFilter.frequency.setTargetAtTime(340 + ratio * 2400 + (active ? 420 : 0), t, 0.07);
  audio.engineGain.gain.setTargetAtTime(active ? 0.095 + ratio * 0.03 : 0.032, t, 0.08);
  audio.rainGain.gain.setTargetAtTime(state.weatherMode === 1 ? 0.045 : 0, t, 0.2);
}

// Auto-attempt audio start on load and unlock on first user interaction.
initAudio();
window.addEventListener('pointerdown', unlockAudio, { passive: true });
window.addEventListener('keydown', unlockAudio, { passive: true });

if (els.soundBtn) {
  els.soundBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    initAudio();
    if (audio.ctx && audio.ctx.state === 'suspended' && state.soundOn) {
      // First press when browser blocked autoplay enables audio cleanly.
      audio.ctx.resume().then(() => { audio.unlocked = true; }).catch(() => {});
      els.soundBtn.textContent = '🔊 ON';
      els.soundBtn.classList.add('active');
      els.soundBtn.classList.remove('muted');
      return;
    }
    state.soundOn = !state.soundOn;
    if (state.soundOn) {
      unlockAudio();
      els.soundBtn.textContent = '🔊 ON';
      els.soundBtn.classList.add('active');
      els.soundBtn.classList.remove('muted');
    } else {
      els.soundBtn.textContent = '🔇 MUTE';
      els.soundBtn.classList.remove('active');
      els.soundBtn.classList.add('muted');
    }
  });
}

// --- Weather / Outside Scenery Mode ---
const WEATHERS = [
  { key: 'sunny', label: '☀ Sunny' },
  { key: 'rain', label: '🌧 Rain' },
  { key: 'snow', label: '❄ Snow' },
  { key: 'night', label: '🌙 Night' },
];
const rainDrops = Array.from({ length: 72 }, () => ({
  x: Math.random(), y: Math.random(), len: 0.06 + Math.random() * 0.09, spd: 1.5 + Math.random() * 1.1,
}));
const snowFlakes = Array.from({ length: 85 }, () => ({
  x: Math.random(), y: Math.random(), r: 1.2 + Math.random() * 2.8, spd: 0.22 + Math.random() * 0.35, drift: (Math.random() - 0.5) * 0.14,
}));
const stars = Array.from({ length: 48 }, () => ({
  x: Math.random(), y: Math.random() * 0.52, r: 0.7 + Math.random() * 1.4, phase: Math.random() * 6.28,
}));

if (els.weatherBtn) {
  els.weatherBtn.addEventListener('click', () => {
    state.weatherMode = (state.weatherMode + 1) % WEATHERS.length;
    els.weatherBtn.textContent = WEATHERS[state.weatherMode].label;
  });
}

function drawWeatherOverlay(w, h, dt, now) {
  const mode = WEATHERS[state.weatherMode].key;
  if (mode === 'rain') {
    ctx.fillStyle = 'rgba(15, 28, 48, 0.42)';
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = 'rgba(186, 230, 253, 0.55)';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    rainDrops.forEach((d) => {
      d.y = (d.y + dt * d.spd) % 1.1;
      d.x = (d.x - dt * 0.28 + 1.2) % 1.2;
      const rx = d.x * w;
      const ry = d.y * h;
      ctx.moveTo(rx, ry);
      ctx.lineTo(rx - 10, ry + d.len * h);
    });
    ctx.stroke();
    // Subtle windshield wiper sweep
    const sweep = Math.sin(now * 0.0042) * 0.85;
    ctx.save();
    ctx.strokeStyle = 'rgba(10, 14, 22, 0.78)';
    ctx.lineWidth = 5;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(w * 0.36, h * 0.96);
    ctx.lineTo(w * 0.36 + Math.sin(sweep) * h * 0.72, h * 0.96 - Math.cos(sweep) * h * 0.72);
    ctx.moveTo(w * 0.64, h * 0.96);
    ctx.lineTo(w * 0.64 + Math.sin(sweep) * h * 0.72, h * 0.96 - Math.cos(sweep) * h * 0.72);
    ctx.stroke();
    ctx.restore();
  } else if (mode === 'snow') {
    ctx.fillStyle = 'rgba(205, 228, 250, 0.24)';
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.88)';
    snowFlakes.forEach((f) => {
      f.y = (f.y + dt * f.spd) % 1.05;
      f.x = (f.x + dt * (f.drift - (state.angle / 90) * 0.16) + 1) % 1;
      ctx.beginPath();
      ctx.arc(f.x * w, f.y * h, f.r, 0, Math.PI * 2);
      ctx.fill();
    });
  } else if (mode === 'night') {
    ctx.fillStyle = 'rgba(2, 6, 20, 0.68)';
    ctx.fillRect(0, 0, w, h);
    stars.forEach((s) => {
      const a = 0.35 + 0.55 * Math.abs(Math.sin(now * 0.0018 + s.phase));
      ctx.fillStyle = `rgba(226, 232, 240, ${a.toFixed(2)})`;
      ctx.beginPath();
      ctx.arc(s.x * w, s.y * h, s.r, 0, Math.PI * 2);
      ctx.fill();
    });
    // Warm headlight cones on road at night
    const grad = ctx.createRadialGradient(w * 0.5, h * 0.98, 10, w * 0.5, h * 0.75, w * 0.42);
    grad.addColorStop(0, 'rgba(254, 240, 138, 0.42)');
    grad.addColorStop(1, 'rgba(254, 240, 138, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, h * 0.4, w, h * 0.6);
  }
}

document.querySelectorAll('[data-cmd="horn"], [data-cmd="musicPrev"], [data-cmd="musicNext"], [data-cmd="volUp"], [data-cmd="volDown"]')
  .forEach((btn) => btn.addEventListener('click', () => {
    if (btn.dataset.cmd === 'horn') playHornTone();
    tx(COMMANDS[btn.dataset.cmd]);
  }));

els.logToggleBtn.addEventListener('click', () => els.logDrawer.classList.toggle('hidden'));

window.addEventListener('keydown', (e) => {
  if (e.repeat) return;
  const k = e.key.toLowerCase();
  if (k === 'w' || k === 'arrowup') { state.throttle = 1; syncDriveLoop(); }
  else if (k === 's' || k === 'arrowdown') { state.throttle = -1; syncDriveLoop(); }
  else if (k === 'a' || k === 'arrowleft') setSteerAngle(-65);
  else if (k === 'd' || k === 'arrowright') setSteerAngle(65);
  else if (k === ' ') { state.throttle = 0; setSteerAngle(0); syncDriveLoop(); }
});
window.addEventListener('keyup', (e) => {
  const k = e.key.toLowerCase();
  if ((k === 'w' || k === 'arrowup') && state.throttle === 1) { state.throttle = 0; syncDriveLoop(); }
  else if ((k === 's' || k === 'arrowdown') && state.throttle === -1) { state.throttle = 0; syncDriveLoop(); }
  else if ((k === 'a' || k === 'arrowleft') && state.angle < 0) setSteerAngle(0);
  else if ((k === 'd' || k === 'arrowright') && state.angle > 0) setSteerAngle(0);
});

const roadImg = new Image();
roadImg.src = 'outside-road.jpg';
const treeImg = new Image();
treeImg.src = 'tree.png';

function drawRoadZoom(w, h, horizonY, panX, bobY, zoom, alpha) {
  if (!roadImg.complete || !roadImg.naturalWidth || alpha <= 0.01) return;
  ctx.save();
  ctx.globalAlpha = alpha;
  const imgAspect = roadImg.naturalWidth / roadImg.naturalHeight;
  const baseW = Math.max(w * 1.18, h * 1.45 * imgAspect);
  const drawW = baseW * zoom;
  const drawH = (baseW / imgAspect) * zoom;
  const dx = w / 2 - drawW / 2 + panX;
  const dy = horizonY - drawH * 0.48 + bobY;
  ctx.drawImage(roadImg, dx, dy, drawW, drawH);
  ctx.restore();
}

function drawTreeSequence(w, h, horizonY, panX, bobY) {
  if (!treeImg.complete || !treeImg.naturalWidth || state.throttle === 0) return;
  const count = 4;
  for (let i = 0; i < count; i++) {
    const z = ((i / count) + state.roadOffset) % 1;
    const depth = z * z;
    const size = h * (0.14 + depth * 0.72);
    const yBase = horizonY + 8 + depth * (h - horizonY + size * 0.25) + bobY;
    const xSpread = w * (0.12 + depth * 0.36);
    const cx = w / 2 + panX * (1 - depth * 0.4);
    ctx.save();
    ctx.globalAlpha = Math.min(0.95, z * 4.0);
    ctx.drawImage(treeImg, cx - xSpread - size * 0.5, yBase - size, size, size);
    ctx.drawImage(treeImg, cx + xSpread - size * 0.5, yBase - size, size, size);
    ctx.restore();
  }
}

function animateCockpit(now) {
  const dt = Math.min(0.1, (now - state.lastTick) / 1000);
  state.lastTick = now;

  const effThrottle = state.parkOn ? 0 : state.throttle;
  const speedFactor = effThrottle * (0.7 + state.speedLevel * 0.65);
  state.roadOffset = (state.roadOffset + speedFactor * dt * 1.45 + 100) % 1;

  const targetKmh = effThrottle !== 0 ? state.speedLevel * 12 : ((!state.parkOn && state.steer !== 0) ? 6 : 0);
  state.kmh += (targetKmh - state.kmh) * Math.min(1, dt * 6);
  els.kmhText.textContent = `${Math.round(state.kmh)}`;
  const needleDeg = -130 + (Math.min(38, state.kmh) / 38) * 260;
  els.speedoNeedle.style.transform = `rotate(${needleDeg.toFixed(1)}deg)`;

  if (effThrottle !== 0) {
    state.driveMs += dt * 1000;
    const sec = Math.floor(state.driveMs / 1000);
    els.driveTime.textContent = `${String(Math.floor(sec / 60)).padStart(2, '0')}:${String(sec % 60).padStart(2, '0')}`;
  }

  const cw = Math.max(1, Math.round(els.canvas.clientWidth));
  const ch = Math.max(1, Math.round(els.canvas.clientHeight));
  if (els.canvas.width !== cw || els.canvas.height !== ch) {
    els.canvas.width = cw;
    els.canvas.height = ch;
  }
  const w = els.canvas.width;
  const h = els.canvas.height;
  const horizonY = h * 0.54;
  const panX = -(state.angle / 90) * (w * 0.08);
  const rollRad = (state.angle / 90) * 0.022;
  const bobY = state.throttle !== 0 ? Math.sin(now * 0.024) * (1.5 + state.speedLevel * 0.9) : 0;

  ctx.clearRect(0, 0, w, h);
  ctx.save();
  ctx.translate(w / 2, horizonY);
  ctx.rotate(rollRad);
  ctx.translate(-w / 2, -horizonY);

  if (roadImg.complete && roadImg.naturalWidth) {
    if (state.throttle === 0) {
      drawRoadZoom(w, h, horizonY, panX, 0, 1.0, 1.0);
    } else {
      const p1 = state.roadOffset;
      const p2 = (state.roadOffset + 0.5) % 1;
      const a1 = 1 - Math.abs(2 * p1 - 1);
      const a2 = 1 - Math.abs(2 * p2 - 1);
      drawRoadZoom(w, h, horizonY, panX, bobY, 1 + p1 * 0.42, 1.0);
      drawRoadZoom(w, h, horizonY, panX, bobY, 1 + p2 * 0.42, a2 / Math.max(0.001, a1 + a2));
    }
    drawTreeSequence(w, h, horizonY, panX, bobY);
  }
  ctx.restore();

  if (state.lightMode > 0) {
    ctx.fillStyle = 'rgba(4, 10, 28, 0.36)';
    ctx.fillRect(0, 0, w, h);
  }

  drawWeatherOverlay(w, h, dt, now);
  syncAudio(now);

  if (state.throttle !== 0) {
    ctx.save();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.16)';
    ctx.lineWidth = 1.5;
    for (let i = 0; i < 16; i++) {
      const ang = (i / 16) * Math.PI * 2;
      const r0 = 180 + ((state.roadOffset * 260 + i * 37) % 180);
      const r1 = r0 + 38 + state.speedLevel * 14;
      ctx.beginPath();
      ctx.moveTo(w / 2 + panX + Math.cos(ang) * r0, horizonY + Math.sin(ang) * r0 * 0.48);
      ctx.lineTo(w / 2 + panX + Math.cos(ang) * r1, horizonY + Math.sin(ang) * r1 * 0.48);
      ctx.stroke();
    }
    ctx.restore();
  }

  requestAnimationFrame(animateCockpit);
}
requestAnimationFrame(animateCockpit);

window.onAndroidBleState = (connected, msg) => {
  setConnected(connected, msg);
  if (connected && !state.androidSynced) {
    state.androidSynced = true;
    setTimeout(() => sendSpeedBurst(state.speedLevel, 'connect-sync'), 300);
  } else if (!connected) {
    state.androidSynced = false;
  }
};

els.connectBtn.addEventListener('click', async () => {
  if (window.AndroidBle) {
    window.AndroidBle.connect();
    return;
  }
  try {
    const device = await navigator.bluetooth.requestDevice({
      filters: [{ namePrefix: 'HH-CAR' }, { namePrefix: 'HH' }],
      optionalServices: [SERVICE_UUID],
    });
    state.device = device;
    device.addEventListener('gattserverdisconnected', () => {
      state.throttle = 0;
      setSteerAngle(0);
      if (state.timer) { clearInterval(state.timer); state.timer = null; }
      state.writeChar = null;
      setConnected(false, 'Disconnected');
      log('Disconnected');
    });
    const server = await device.gatt.connect();
    const svc = await server.getPrimaryService(SERVICE_UUID);
    state.writeChar = await svc.getCharacteristic(WRITE_UUID);
    try {
      const n = await svc.getCharacteristic(NOTIFY_UUID);
      await n.startNotifications();
      n.addEventListener('characteristicvaluechanged', (ev) => {
        const v = Array.from(new Uint8Array(ev.target.value.buffer), (b) => b.toString(16).padStart(2, '0')).join(' ');
        log(`RX: ${v}`);
      });
    } catch {}
    setConnected(true, device.name || 'Connected');
    log('Connected to ae01');
    setTimeout(() => sendSpeedBurst(state.speedLevel, 'connect-sync'), 300);
  } catch (err) {
    setConnected(false, 'Disconnected');
    log(err.message);
  }
});

els.disconnectBtn.addEventListener('click', () => {
  if (window.AndroidBle) {
    window.AndroidBle.disconnect();
    return;
  }
  state.device?.gatt.disconnect();
});
