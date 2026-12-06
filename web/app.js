'use strict';

const SERVICE_UUID = '0000ae30-0000-1000-8000-00805f9b34fb';
const WRITE_UUID = '0000ae01-0000-1000-8000-00805f9b34fb';
const NOTIFY_UUID = '0000ae02-0000-1000-8000-00805f9b34fb';

function frame(opcode, param) {
  const sum = (0x54 + 0x43 + opcode + param) & 0xff;
  return new Uint8Array([0x54, 0x43, opcode, param, sum]);
}

const COMMANDS = {
  forward: frame(0x10, 0x10),
  backward: frame(0x10, 0x20),
  left: frame(0x10, 0x01),
  right: frame(0x10, 0x02),
  stop: frame(0x10, 0x00),
  speed1: frame(0x20, 0x00),
  speed2: frame(0x20, 0x01),
  speed3: frame(0x20, 0x02),
  swingOn: frame(0x30, 0x01),
  swingOff: frame(0x30, 0x00),
  parkOff: frame(0x40, 0x00),
  parkOn: frame(0x40, 0x01),
  horn: frame(0x53, 0x01),
  lightOff: frame(0x60, 0x00),
  lightOn: frame(0x60, 0x01),
  lightFlash: frame(0x60, 0x02),
  musicOn: frame(0x51, 0x00),
  musicOff: frame(0x51, 0x01),
  musicPrev: frame(0x51, 0x02),
  musicNext: frame(0x51, 0x03),
  volDown: frame(0x52, 0x80),
  volUp: frame(0x52, 0x81),
};

const state = {
  device: null, writeChar: null, timer: null,
  lightMode: 0, swingOn: false, musicOn: false, parkOn: false,
};
const els = {
  statusBadge: document.getElementById('statusBadge'),
  connectBtn: document.getElementById('connectBtn'),
  disconnectBtn: document.getElementById('disconnectBtn'),
  logOutput: document.getElementById('logOutput'),
};

function log(msg) {
  els.logOutput.textContent += `[${new Date().toLocaleTimeString()}] ${msg}\n`;
  els.logOutput.scrollTop = els.logOutput.scrollHeight;
}

function setConnected(ok, text) {
  els.statusBadge.textContent = text;
  els.statusBadge.className = `badge ${ok ? 'on' : 'off'}`;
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

async function connect() {
  try {
    const device = await navigator.bluetooth.requestDevice({
      filters: [{ namePrefix: 'HH-CAR' }, { namePrefix: 'HH' }],
      optionalServices: [SERVICE_UUID],
    });
    state.device = device;
    device.addEventListener('gattserverdisconnected', () => {
      stopRepeat();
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
      n.addEventListener('characteristicvaluechanged', (e) => {
        const v = Array.from(new Uint8Array(e.target.value.buffer), (b) => b.toString(16).padStart(2, '0')).join(' ');
        log(`RX: ${v}`);
      });
    } catch {}
    setConnected(true, device.name || 'Connected');
    log('Connected to ae01');
    await tx(COMMANDS.parkOff);
  } catch (err) {
    setConnected(false, 'Disconnected');
    log(err.message);
  }
}

function stopRepeat() {
  if (state.timer) { clearInterval(state.timer); state.timer = null; }
}

els.connectBtn.addEventListener('click', connect);
els.disconnectBtn.addEventListener('click', () => state.device?.gatt.disconnect());

document.querySelectorAll('.pad-btn').forEach((btn) => {
  const cmd = btn.dataset.cmd;
  if (cmd === 'stop') {
    btn.addEventListener('pointerdown', () => { stopRepeat(); tx(COMMANDS.stop); });
    return;
  }
  btn.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    stopRepeat();
    tx(COMMANDS[cmd]);
    state.timer = setInterval(() => tx(COMMANDS[cmd]), 100);
  });
  const end = () => { if (state.timer) { stopRepeat(); tx(COMMANDS.stop); } };
  btn.addEventListener('pointerup', end);
  btn.addEventListener('pointercancel', end);
  btn.addEventListener('pointerleave', end);
});

document.querySelectorAll('.aux').forEach((btn) => {
  btn.addEventListener('click', () => {
    const cmd = btn.dataset.cmd;
    if (cmd === 'lights') {
      state.lightMode = (state.lightMode + 1) % 3;
      const modes = [
        ['Light: Off', COMMANDS.lightOff],
        ['Light: On', COMMANDS.lightOn],
        ['Light: Flash', COMMANDS.lightFlash],
      ];
      btn.textContent = modes[state.lightMode][0];
      tx(modes[state.lightMode][1]);
    } else if (cmd === 'swing') {
      state.swingOn = !state.swingOn;
      tx(state.swingOn ? COMMANDS.swingOn : COMMANDS.swingOff);
    } else if (cmd === 'park') {
      state.parkOn = !state.parkOn;
      btn.textContent = state.parkOn ? 'Park: On' : 'Park: Off';
      tx(state.parkOn ? COMMANDS.parkOn : COMMANDS.parkOff);
    } else if (cmd === 'music') {
      state.musicOn = !state.musicOn;
      btn.textContent = state.musicOn ? 'Music: On' : 'Music: Off';
      tx(state.musicOn ? COMMANDS.musicOn : COMMANDS.musicOff);
    } else {
      tx(COMMANDS[cmd]);
    }
  });
});
