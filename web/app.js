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
  lightMode: 0,
  swingOn: false,
  musicOn: false,
  parkOn: false,
  roadOffset: 0,
  rpm: 0,
  driveMs: 0,
  lastTick: performance.now(),
};

const els = {
  connDot: document.getElementById('connDot'),
  statusBadge: document.getElementById('statusBadge'),
  connectBtn: document.getElementById('connectBtn'),
  disconnectBtn: document.getElementById('disconnectBtn'),
  wheelWrap: document.getElementById('wheelWrap'),
  wheelCanvas: document.getElementById('wheelCanvas'),
  cockpitImg: document.getElementById('cockpitImg'),
  steerHud: document.getElementById('steerHud'),
  motionBadge: document.getElementById('motionBadge'),
  gearIndicator: document.getElementById('gearIndicator'),
  driveTime: document.getElementById('driveTime'),
  headlightGlow: document.getElementById('headlightGlow'),
  lightLed: document.getElementById('lightLed'),
  lightLbl: document.getElementById('lightLbl'),
  musicLed: document.getElementById('musicLed'),
  musicLbl: document.getElementById('musicLbl'),
  rpmSpans: Array.from(document.querySelectorAll('#rpmBar span')),
  canvas: document.getElementById('roadCanvas'),
  logOutput: document.getElementById('logOutput'),
};
const ctx = els.canvas.getContext('2d');
const wCtx = els.wheelCanvas.getContext('2d');

function drawPhotoWheel() {
  const img = els.cockpitImg;
  if (!img.complete || !img.naturalWidth) return;
  const cw = els.wheelCanvas.width;
  const ch = els.wheelCanvas.height;
  wCtx.clearRect(0, 0, cw, ch);
  wCtx.save();
  wCtx.beginPath();
  wCtx.arc(cw / 2, ch / 2, cw * 0.48, 0, Math.PI * 2);
  wCtx.clip();
  // Crop the steering wheel region from cockpit-bg.jpg (center-x ~ 50%, center-y ~ 62%, width ~ 31%)
  const sx = img.naturalWidth * 0.344;
  const sy = img.naturalHeight * 0.345;
  const sw = img.naturalWidth * 0.312;
  const sh = img.naturalHeight * 0.555;
  wCtx.drawImage(img, sx, sy, sw, sh, 0, 0, cw, ch);
  wCtx.restore();
}
if (els.cockpitImg.complete) drawPhotoWheel();
els.cockpitImg.addEventListener('load', drawPhotoWheel);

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

async function tx(bytes) {
  if (!state.writeChar || !state.device?.gatt.connected) return;
  try {
    await state.writeChar.writeValueWithoutResponse(bytes);
  } catch (err) {
    log(`TX error: ${err.message}`);
  }
}

function currentDriveKey() {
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
  els.motionBadge.textContent = key === 'stop' ? 'IDLE' : key.toUpperCase();

  if (key === 'stop') {
    if (state.timer) {
      clearInterval(state.timer);
      state.timer = null;
      tx(COMMANDS.stop);
    }
    return;
  }

  tx(COMMANDS[key]);
  if (!state.timer) {
    state.timer = setInterval(() => tx(COMMANDS[currentDriveKey()]), 100);
  }
}

function setSteerAngle(deg) {
  const clamped = Math.max(-90, Math.min(90, deg));
  state.angle = clamped;
  els.wheelCanvas.style.transform = `rotate(${clamped}deg)`;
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
  els.wheelWrap.setPointerCapture(e.pointerId);
  setSteerAngle(pointerAngle(e));
});
els.wheelWrap.addEventListener('pointermove', (e) => {
  if (state.draggingWheel) setSteerAngle(pointerAngle(e));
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
  const step = e.deltaY < 0 ? 22 : -22; // wheel up -> right (+), wheel down -> left (-)
  setSteerAngle(state.angle + step);
  clearTimeout(wheelIdleTimer);
  wheelIdleTimer = setTimeout(() => setSteerAngle(0), 550);
}, { passive: false });

document.querySelectorAll('.pedal').forEach((btn) => {
  const dir = btn.dataset.cmd === 'forward' ? 1 : -1;
  btn.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    btn.classList.add('active');
    state.throttle = dir;
    syncDriveLoop();
  });
  const release = () => {
    btn.classList.remove('active');
    if (state.throttle === dir) {
      state.throttle = 0;
      syncDriveLoop();
    }
  };
  btn.addEventListener('pointerup', release);
  btn.addEventListener('pointercancel', release);
  btn.addEventListener('pointerleave', release);
});

document.querySelector('.stop-spot').addEventListener('click', () => {
  state.throttle = 0;
  setSteerAngle(0);
  if (state.timer) { clearInterval(state.timer); state.timer = null; }
  tx(COMMANDS.stop);
  syncDriveLoop();
});

document.querySelectorAll('.pill').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.pill').forEach((p) => p.classList.remove('active'));
    btn.classList.add('active');
    state.speedLevel = parseInt(btn.textContent, 10) || 1;
    tx(COMMANDS[btn.dataset.cmd]);
  });
});

document.getElementById('lightBtn').addEventListener('click', () => {
  state.lightMode = (state.lightMode + 1) % 3;
  const modes = [
    ['OFF', COMMANDS.lightOff, ''],
    ['ON', COMMANDS.lightOn, 'on'],
    ['FLASH', COMMANDS.lightFlash, 'flash'],
  ];
  const [label, cmd, glow] = modes[state.lightMode];
  els.lightLbl.textContent = label;
  els.lightLed.classList.toggle('on', state.lightMode > 0);
  els.headlightGlow.className = `headlight-glow ${glow}`.trim();
  tx(cmd);
});

document.getElementById('musicBtn').addEventListener('click', () => {
  state.musicOn = !state.musicOn;
  els.musicLbl.textContent = state.musicOn ? 'ON' : 'OFF';
  els.musicLed.classList.toggle('on', state.musicOn);
  tx(state.musicOn ? COMMANDS.musicOn : COMMANDS.musicOff);
});

document.getElementById('parkBtn').addEventListener('click', (e) => {
  state.parkOn = !state.parkOn;
  e.currentTarget.textContent = state.parkOn ? 'P · ON' : 'P · OFF';
  e.currentTarget.classList.toggle('active', state.parkOn);
  tx(state.parkOn ? COMMANDS.parkOn : COMMANDS.parkOff);
  syncDriveLoop();
});

document.getElementById('swingBtn').addEventListener('click', (e) => {
  state.swingOn = !state.swingOn;
  e.currentTarget.classList.toggle('active', state.swingOn);
  tx(state.swingOn ? COMMANDS.swingOn : COMMANDS.swingOff);
});

document.querySelectorAll('[data-cmd="horn"], [data-cmd="musicPrev"], [data-cmd="musicNext"], [data-cmd="volUp"], [data-cmd="volDown"]')
  .forEach((btn) => btn.addEventListener('click', () => tx(COMMANDS[btn.dataset.cmd])));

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

// Animated race track windshield + RPM bar
function animateCockpit(now) {
  const dt = Math.min(0.1, (now - state.lastTick) / 1000);
  state.lastTick = now;

  const speedFactor = state.throttle * (0.6 + state.speedLevel * 0.45);
  state.roadOffset = (state.roadOffset + speedFactor * dt * 14 + 100) % 1;

  const targetRpm = state.throttle !== 0 ? (3 + state.speedLevel * 2.2) : (state.steer !== 0 ? 3 : 0);
  state.rpm += (targetRpm - state.rpm) * Math.min(1, dt * 8);
  const litCount = Math.round(state.rpm);
  els.rpmSpans.forEach((sp, i) => {
    sp.className = '';
    if (i < litCount) sp.className = i < 4 ? 'lit-g' : i < 7 ? 'lit-y' : 'lit-r';
  });

  if (state.throttle !== 0) {
    state.driveMs += dt * 1000;
    const sec = Math.floor(state.driveMs / 1000);
    els.driveTime.textContent = `${String(Math.floor(sec / 60)).padStart(2, '0')}:${String(sec % 60).padStart(2, '0')}`;
  }

  const w = els.canvas.width;
  const h = els.canvas.height;
  const horizon = h * 0.42;
  const curve = (state.angle / 90) * 140;

  // Draw full animated race track inside windshield (sky, side grandstands/posts, road, kerbs, dashes)
  const sky = ctx.createLinearGradient(0, 0, 0, horizon);
  sky.addColorStop(0, state.lightMode > 0 ? '#0b1526' : '#1e293b');
  sky.addColorStop(1, state.lightMode > 0 ? '#1e3a5f' : '#64748b');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, w, horizon);

  ctx.fillStyle = '#1f2937';
  ctx.fillRect(0, horizon, w, h - horizon);

  const topCenter = w / 2 + curve;
  const topHalf = 46;
  const botHalf = w * 0.46;

  // Asphalt road
  ctx.fillStyle = '#374151';
  ctx.beginPath();
  ctx.moveTo(topCenter - topHalf, horizon);
  ctx.lineTo(topCenter + topHalf, horizon);
  ctx.lineTo(w / 2 + botHalf, h);
  ctx.lineTo(w / 2 - botHalf, h);
  ctx.closePath();
  ctx.fill();

  // Moving side barriers/posts + racing kerbs + center dashes
  const strips = 10;
  for (let i = 0; i < strips; i++) {
    const t0 = ((i + state.roadOffset) % strips) / strips;
    const t1 = Math.min(1, t0 + 0.06);
    const p0 = t0 * t0;
    const p1 = t1 * t1;
    const y0 = horizon + p0 * (h - horizon);
    const y1 = horizon + p1 * (h - horizon);
    const cx0 = w / 2 + curve * (1 - p0);
    const cx1 = w / 2 + curve * (1 - p1);
    const hw0 = topHalf + p0 * (botHalf - topHalf);

    // Side guardrail posts (illusion of side scenery moving past)
    ctx.fillStyle = '#94a3b8';
    const postH = 8 + p0 * 24;
    ctx.fillRect(cx0 - hw0 - 18 - p0 * 35, y0 - postH, 4 + p0 * 5, postH);
    ctx.fillRect(cx0 + hw0 + 14 + p0 * 35, y0 - postH, 4 + p0 * 5, postH);

    // Red/white racing kerbs
    ctx.fillStyle = i % 2 === 0 ? '#ef4444' : '#f8fafc';
    ctx.fillRect(cx0 - hw0 - 6, y0, 8 + p0 * 10, Math.max(2, y1 - y0));
    ctx.fillRect(cx0 + hw0 - 2, y0, 8 + p0 * 10, Math.max(2, y1 - y0));

    // Yellow center dashes
    ctx.fillStyle = '#facc15';
    const dw = 3 + p0 * 5;
    ctx.beginPath();
    ctx.moveTo(cx0 - dw, y0);
    ctx.lineTo(cx0 + dw, y0);
    ctx.lineTo(cx1 + dw, y1);
    ctx.lineTo(cx1 - dw, y1);
    ctx.fill();
  }

  requestAnimationFrame(animateCockpit);
}
requestAnimationFrame(animateCockpit);

els.connectBtn.addEventListener('click', async () => {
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
  } catch (err) {
    setConnected(false, 'Disconnected');
    log(err.message);
  }
});

els.disconnectBtn.addEventListener('click', () => state.device?.gatt.disconnect());
