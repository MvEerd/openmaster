import { Brick } from './brick/brick';
import { Cmds } from './brick/protocol';
import { AREA, DndMap, EVENTS, POINT, appendPoint, clampToArea, emptyMap, exportMaps, factors, importMaps, loadMap, plan, saveMap } from './area15/dnd';
import { pollTool, Runner, downloadPlan, SPEED_POWER, startCommands } from './area15/program';
import type { Step } from './area15/dnd';
import { Flags } from './engine/flags';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const button = (id: string) => $(id) as HTMLButtonElement;
const brick = new Brick();
const stateBar = document.querySelector<HTMLElement>('.link-state')!;
const log = $('log');
let mapIndex = 0;
let route = loadMap(mapIndex);
let runner: Runner | undefined;
let runningMap: DndMap | undefined;
let runBusy = false;
let cancelStart = false;
let recording = false;
let recordingDraft = false;
let routeBeforeRecording: DndMap | undefined;
let recordX = 0;
let recordY = 0;
let recordHeading = 0;
let recordLastAt = 0;
let recordWheels: [number, number] = [0, 0];
const DEFAULTS = { pixel: 595, angle: 55, turn: 0, lever: 0 };

brick.log = (message) => {
  log.textContent = `${new Date().toLocaleTimeString()} ${message}\n${log.textContent}`.slice(0, 7000);
};

function refreshLink() {
  const state = brick.state;
  stateBar.dataset.state = state;
  $('link-state').textContent = state === 'unlocked' ? 'Unlocked' : state === 'connected' ? 'Connected · locked' : brick.supported ? 'Disconnected' : 'Use Chrome or Edge';
  $('connect').textContent = state === 'disconnected' ? 'Connect tower' : 'Disconnect';
  button('connect').disabled = !brick.supported || (runBusy && state !== 'disconnected');
  button('unlock').disabled = state === 'disconnected' || state === 'unlocked' || runBusy;
  $('unlock').textContent = state === 'unlocked' ? 'Unlocked ✓' : state === 'connected' ? 'Unlock brick' : 'Unlock brick';
  button('reconnect').hidden = !brick.supported || state !== 'disconnected';
  button('check-link').disabled = state === 'disconnected' || runBusy;
  button('safe-stop').disabled = state === 'disconnected';
  document.querySelectorAll<HTMLButtonElement>('[data-drive]').forEach((button) => (button.disabled = state !== 'unlocked' || runBusy));
  button('run-route').disabled = state !== 'unlocked' || runBusy || route.nodes.length < 2;
  button('distance-test').disabled = state !== 'unlocked' || runBusy || recordingDraft;
  button('angle-test').disabled = state !== 'unlocked' || runBusy || recordingDraft;
  button('record-route').disabled = runBusy || (!recording && (state !== 'unlocked' || recordingDraft));
  button('save-recording').disabled = recording || !recordingDraft || route.nodes.length < 2;
  button('record-route').textContent = recording ? 'Finish recording' : 'Record manual drive';
  button('discard-recording').hidden = !recordingDraft;
  button('export-routes').disabled = recordingDraft;
  button('import-routes').disabled = recordingDraft;
}
brick.onStateChange = refreshLink;
if (brick.supported) {
  (navigator as unknown as { serial: EventTarget }).serial.addEventListener('disconnect', (event) => {
    brick.handlePortDisconnect((event as Event & { port?: unknown }).port);
    refreshLink();
  });
}

$('connect').onclick = async () => {
  if (brick.state !== 'disconnected') {
    await brick.disconnect();
    $('link-message').textContent = 'Tower disconnected.';
    refreshLink();
    return;
  }
  try {
    await brick.connect();
    $('link-message').textContent = 'Tower connected. Unlock the brick to enable drive and route controls.';
  } catch (error) {
    $('link-message').textContent = String(error instanceof Error ? error.message : error);
  }
  refreshLink();
};
$('reconnect').onclick = async () => {
  try {
    const ok = await brick.reconnect();
    $('link-message').textContent = ok ? 'Tower reconnected. Unlock the brick before driving.' : brick.lastError;
  } catch (error) {
    $('link-message').textContent = `Reconnect failed: ${String(error)}`;
  }
  refreshLink();
};
$('unlock').onclick = async () => {
  button('unlock').disabled = true;
  $('unlock').textContent = 'Unlocking…';
  const ok = await brick.unlock();
  $('link-message').textContent = ok ? 'Brick unlocked. Hardware controls are ready.' : brick.lastError || 'Unlock did not complete. Check the connection log.';
  refreshLink();
};
$('check-link').onclick = async () => {
  $('diagnostic').textContent = 'Checking…';
  $('link-message').textContent = 'Checking serial response and battery.';
  const alive = await brick.alive();
  const battery = alive ? await brick.battery() : null;
  const unlocked = alive && (brick.state === 'unlocked' || await brick.unlock());
  $('battery').textContent = battery === null ? '—' : `${(battery / 1000).toFixed(2)} V`;
  $('diagnostic').textContent = !alive ? 'No reply' : unlocked ? 'Ready' : 'Unlock failed';
  $('link-message').textContent = !alive ? 'Port is open, but the brick did not answer. Check its power and tower placement.' : unlocked ? 'Tower and brick are responding.' : 'Brick answered but did not accept the unlock handshake.';
  refreshLink();
};
$('safe-stop').onclick = async () => {
  if (runBusy) {
    ($('stop-route') as HTMLButtonElement).click();
    return;
  }
  try {
    await brick.send(Cmds.stopAllTasks());
    await brick.send(Cmds.off('012'));
    $('link-message').textContent = 'All tasks stopped; motors switched off.';
  } catch (error) {
    $('link-message').textContent = `Stop failed: ${String(error)}`;
  }
};

const driveValues: Record<string, [number, number]> = { forward: [7, 7], reverse: [-7, -7], left: [-7, 7], right: [7, -7] };
let heldDrive = '';
function recordMotorCommand(left: number, right: number) {
  if (!recording) return;
  const now = performance.now();
  const seconds = Math.max(0, now - recordLastAt) / 1000;
  const [oldLeft, oldRight] = recordWheels;
  const rotation = ((oldLeft - oldRight) / 14) * 120 * seconds * Math.PI / 180;
  const distance = ((oldLeft + oldRight) / 14) * 25 * seconds;
  const midpoint = recordHeading + rotation / 2;
  recordX += Math.cos(midpoint) * distance;
  recordY += Math.sin(midpoint) * distance;
  recordHeading += rotation;
  recordLastAt = now;
  recordWheels = [left, right];

  const [x, y] = clampToArea(recordX, recordY);
  const last = route.nodes[route.nodes.length - 1];
  if (Math.hypot(x - last.x, y - last.y) >= 5) {
    appendPoint(route, x, y);
    renderRoute();
  }
}
function setManualDrive(direction: string, owner: string) {
  if (runBusy || brick.state !== 'unlocked') {
    void stopManual(owner);
    return;
  }
  if (heldDrive === `${owner}:${direction}`) return;
  heldDrive = `${owner}:${direction}`;
  recordMotorCommand(...driveValues[direction]);
  void brick.send(Cmds.drive(...driveValues[direction]));
}
let gamepadTarget: [number, number] | null = null;
let gamepadPumpActive = false;
let lastGamepadPair = '';
let gamepadThrottle = 0;
let gamepadSteering = 0;
const keyboardAxes: Record<string, [number, number]> = {
  ArrowUp: [1, 0], ArrowDown: [-1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1]
};
const heldKeys = new Set<string>();
function setMixedWheels(left: number, right: number) {
  const key = `${left},${right}`;
  if (runBusy || brick.state !== 'unlocked') {
    gamepadTarget = null;
    void stopManual('mixed');
    return;
  }
  if (heldDrive === `mixed:${key}`) return;
  heldDrive = `mixed:${key}`;
  recordMotorCommand(left, right);
  if (key === lastGamepadPair && !gamepadTarget) return;
  gamepadTarget = [left, right];
  if (gamepadPumpActive) return;
  gamepadPumpActive = true;
  void (async () => {
    while (gamepadTarget) {
      const pair = gamepadTarget;
      gamepadTarget = null;
      const nextKey = `${pair[0]},${pair[1]}`;
      if (nextKey === lastGamepadPair) continue;
      lastGamepadPair = nextKey;
      await brick.send(Cmds.drive(pair[0], pair[1]));
    }
    gamepadPumpActive = false;
  })();
}
async function stopManual(owner?: string) {
  if (!heldDrive || (owner && !heldDrive.startsWith(`${owner}:`))) return;
  recordMotorCommand(0, 0);
  heldDrive = '';
  if (!owner || owner === 'mixed') {
    gamepadTarget = null;
    lastGamepadPair = '';
  }
  if (brick.state !== 'disconnected') await brick.send(Cmds.float('01'));
}
function updateMixedControl() {
  const keyboard = [...heldKeys].reduce(([throttle, steering], key) => {
    const [drive, turn] = keyboardAxes[key];
    return [throttle + drive, steering + turn];
  }, [0, 0]);
  const throttle = Math.max(-1, Math.min(1, gamepadThrottle + keyboard[0]));
  const steering = Math.max(-1, Math.min(1, gamepadSteering + keyboard[1]));
  const drive = throttle * 7;
  const turn = steering * 7;
  const left = Math.max(-7, Math.min(7, Math.round(drive + turn)));
  const right = Math.max(-7, Math.min(7, Math.round(drive - turn)));
  if (left || right) setMixedWheels(left, right);
  else void stopManual('mixed');
}
document.querySelectorAll<HTMLButtonElement>('[data-drive]').forEach((button) => {
  const direction = button.dataset.drive!;
  button.addEventListener('pointerdown', (event) => {
    event.preventDefault();
    if (runBusy || brick.state !== 'unlocked') return;
    if (direction === 'stop') void stopManual();
    else setManualDrive(direction, 'manual');
    button.setPointerCapture(event.pointerId);
  });
  button.addEventListener('pointerup', () => void stopManual('manual'));
  button.addEventListener('pointercancel', () => void stopManual('manual'));
  button.addEventListener('lostpointercapture', () => void stopManual('manual'));
});
window.addEventListener('keydown', (event) => {
  if (!keyboardAxes[event.key] || runBusy || brick.state !== 'unlocked') return;
  event.preventDefault();
  heldKeys.add(event.key);
  updateMixedControl();
});
window.addEventListener('keyup', (event) => {
  if (!keyboardAxes[event.key]) return;
  heldKeys.delete(event.key);
  updateMixedControl();
});
window.addEventListener('blur', () => { heldKeys.clear(); void stopManual(); });
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) return;
  heldKeys.clear();
  gamepadThrottle = 0;
  gamepadSteering = 0;
  void stopManual();
});

// Standard browser gamepad mapping: left stick mixes throttle and steering; D-pad is digital.
const gamepadStatus = $('gamepad-status');
function pollGamepad() {
  const pads = navigator.getGamepads?.() ?? [];
  const pad = Array.from(pads).find((candidate) => candidate?.connected) ?? null;
  if (!pad) {
    gamepadThrottle = 0;
    gamepadSteering = 0;
    gamepadStatus.textContent = 'Gamepad: connect one, then use the left stick or D-pad.';
    updateMixedControl();
    requestAnimationFrame(pollGamepad);
    return;
  }
  gamepadStatus.textContent = `Gamepad: ${pad.id} · combine stick and arrow keys to steer while moving`;

  let x = pad.axes[0] ?? 0;
  let y = pad.axes[1] ?? 0;
  const pressed = (index: number) => pad.buttons[index]?.pressed ?? false;
  if (pressed(12)) y = -1;
  else if (pressed(13)) y = 1;
  if (pressed(14)) x = -1;
  else if (pressed(15)) x = 1;

  const shape = (value: number) => {
    const deadzone = 0.18;
    const magnitude = Math.abs(value);
    return magnitude <= deadzone ? 0 : Math.sign(value) * (magnitude - deadzone) / (1 - deadzone);
  };
  gamepadThrottle = -shape(y);
  gamepadSteering = shape(x);
  if (document.hidden || !document.hasFocus() || runBusy || brick.state !== 'unlocked') {
    gamepadThrottle = 0;
    gamepadSteering = 0;
  }
  updateMixedControl();
  requestAnimationFrame(pollGamepad);
}
requestAnimationFrame(pollGamepad);

// Route editor. Its model uses the game's route geometry only; it loads no game graphics, audio, or other assets.
const svg = $('route-map') as unknown as SVGSVGElement;
const grid = $('grid') as unknown as SVGGElement;
const routeLine = $('route-line') as unknown as SVGPolylineElement;
const routeNodes = $('route-nodes') as unknown as SVGGElement;
const marker = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
marker.setAttribute('r', '4');
marker.setAttribute('fill', '#f08a54');
marker.setAttribute('stroke', '#fff1e5');
marker.setAttribute('stroke-width', '1.5');
marker.setAttribute('visibility', 'hidden');
svg.append(marker);
for (let n = 0; n <= 300; n += 30) {
  for (const [x1, y1, x2, y2] of [[n, 0, n, 300], [0, n, 300, n]]) {
    const line = document.createElementNS('http://www.w3.org/2000/svg', 'line');
    for (const [key, value] of Object.entries({ x1, y1, x2, y2 })) line.setAttribute(key, String(value));
    line.setAttribute('class', n === 0 || n === 300 ? 'axis' : 'gridline');
    grid.append(line);
  }
}
const actionSelect = $('point-action') as HTMLSelectElement;
for (const [category, names] of [['Claw', EVENTS.filter((n) => n.startsWith('Claw'))], ['Fork', EVENTS.filter((n) => n.startsWith('Fork'))], ['Blade', EVENTS.filter((n) => n.startsWith('Blade'))], ['Wait', EVENTS.filter((n) => n.startsWith('Wait'))]] as const) {
  const group = document.createElement('optgroup');
  group.label = category;
  names.forEach((name) => {
    const option = document.createElement('option');
    option.value = String(EVENTS.indexOf(name));
    option.textContent = name.replace(/([a-z])([A-Z0-9])/g, '$1 $2');
    group.append(option);
  });
  actionSelect.append(group);
}

function renderRoute() {
  const coords = route.nodes.map((node) => `${node.x - AREA.x0},${node.y - AREA.y0}`);
  if (route.loop && route.nodes.length > 1) coords.push(`${route.nodes[0].x - AREA.x0},${route.nodes[0].y - AREA.y0}`);
  routeLine.setAttribute('points', coords.join(' '));
  routeNodes.replaceChildren();
  route.nodes.forEach((node, index) => {
    const group = document.createElementNS('http://www.w3.org/2000/svg', 'g');
    const circle = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
    circle.setAttribute('cx', String(node.x - AREA.x0));
    circle.setAttribute('cy', String(node.y - AREA.y0));
    circle.setAttribute('r', index === 0 ? '6' : '4.5');
    if (index === 0) circle.setAttribute('class', 'start');
    const label = document.createElementNS('http://www.w3.org/2000/svg', 'text');
    label.setAttribute('x', String(node.x - AREA.x0));
    label.setAttribute('y', String(node.y - AREA.y0));
    label.textContent = index === 0 ? 'S' : node.type === POINT ? String(index) : EVENTS[node.type] ?? String(index);
    group.append(circle, label);
    routeNodes.append(group);
  });
  const moves = plan(route, currentFactors()).filter((step): step is Extract<Step, { op: 'move' }> => step.op === 'move');
  $('route-distance').textContent = `${(moves.reduce((sum, move) => sum + Math.abs(move.px), 0) / 100).toFixed(2)} m`;
  $('route-turns').textContent = String(moves.filter((move) => Math.abs(move.deg) >= 1).length);
  ($('route-loop') as HTMLInputElement).disabled = route.nodes.length < 2;
  if (route.nodes.length < 2) route.loop = false;
  ($('route-loop') as HTMLInputElement).checked = route.loop;
  button('run-route').disabled = brick.state !== 'unlocked' || runBusy || route.nodes.length < 2;
  button('run-route').disabled = button('run-route').disabled || recordingDraft;
  button('undo-point').disabled = recording || route.nodes.length < 2;
  button('clear-route').disabled = recording;
  $('map-select').toggleAttribute('disabled', recordingDraft);
  ($('route-loop') as HTMLInputElement).disabled = route.nodes.length < 2 || recording;
  button('save-recording').disabled = recording || !recordingDraft || route.nodes.length < 2;
  button('record-route').textContent = recording ? 'Finish recording' : 'Record manual drive';
  button('record-route').disabled = runBusy || (!recording && (brick.state !== 'unlocked' || recordingDraft));
  button('discard-recording').hidden = !recordingDraft;
  button('distance-test').disabled = brick.state !== 'unlocked' || runBusy || recordingDraft;
  button('angle-test').disabled = brick.state !== 'unlocked' || runBusy || recordingDraft;
  if (!recordingDraft) saveMap(mapIndex, route);
}

function currentFactors() {
  const pixel = Number(($('pixel-cal') as HTMLInputElement).value) || DEFAULTS.pixel;
  const angle = Number(($('angle-cal') as HTMLInputElement).value) || DEFAULTS.angle;
  const turn = Number(($('turn-cal') as HTMLInputElement).value) || 0;
  return factors(pixel, angle, turn || undefined);
}

svg.addEventListener('click', (event) => {
  if (runBusy || recording) return;
  const rect = svg.getBoundingClientRect();
  const x = Math.round(AREA.x0 + ((event.clientX - rect.left) / rect.width) * 300);
  const y = Math.round(AREA.y0 + ((event.clientY - rect.top) / rect.height) * 300);
  const type = Number(actionSelect.value);
  if (type === POINT) appendPoint(route, x, y);
  else if (x >= AREA.x0 && x < AREA.x1 && y >= AREA.y0 && y < AREA.y1 && !route.loop) route.nodes.push({ type, x, y });
  renderRoute();
});
$('map-select').onchange = () => {
  if (recordingDraft) return;
  mapIndex = Number(($('map-select') as HTMLSelectElement).value) - 1;
  route = loadMap(mapIndex);
  renderRoute();
};
$('undo-point').onclick = () => { if (!runBusy && !recording && route.nodes.length > 1) { route.nodes.pop(); renderRoute(); } };
$('clear-route').onclick = () => { if (!runBusy && !recording) { route = emptyMap(); renderRoute(); } };
$('route-loop').onchange = () => { route.loop = ($('route-loop') as HTMLInputElement).checked; renderRoute(); };

button('record-route').onclick = async () => {
  if (recording) {
    recordMotorCommand(0, 0);
    await stopManual();
    recording = false;
    $('record-status').textContent = route.nodes.length > 1
      ? 'Take ready. The path is estimated from motor power and time; edit it to match the actual drive, then save it to this map.'
      : 'No movement was recorded. Start another take and drive for a few seconds.';
    renderRoute();
    return;
  }
  if (recordingDraft) return;
  await stopManual();
  routeBeforeRecording = route;
  route = emptyMap();
  recordingDraft = true;
  recording = true;
  recordX = route.nodes[0].x;
  recordY = route.nodes[0].y;
  recordHeading = 0;
  recordLastAt = performance.now();
  recordWheels = [0, 0];
  $('record-status').textContent = 'Recording manual motor commands. Drive using the pad, arrow keys, or gamepad; finish the take when done.';
  renderRoute();
};
button('save-recording').onclick = () => {
  if (!recordingDraft || recording || route.nodes.length < 2) return;
  saveMap(mapIndex, route);
  recordingDraft = false;
  routeBeforeRecording = undefined;
  $('record-status').textContent = 'Take saved to this map. You can edit it and run the route above.';
  renderRoute();
};
button('discard-recording').onclick = async () => {
  if (!recordingDraft) return;
  if (recording) {
    recordMotorCommand(0, 0);
    await stopManual();
  }
  recording = false;
  recordingDraft = false;
  route = routeBeforeRecording ?? loadMap(mapIndex);
  routeBeforeRecording = undefined;
  $('record-status').textContent = 'Recording discarded.';
  renderRoute();
};
$('export-routes').onclick = () => {
  if (recordingDraft) return;
  const url = URL.createObjectURL(new Blob([exportMaps()], { type: 'application/json' }));
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = 'openmaster-routes.json';
  anchor.click();
  URL.revokeObjectURL(url);
};
$('import-routes').onclick = () => ($('route-file') as HTMLInputElement).click();
($('route-file') as HTMLInputElement).onchange = async () => {
  if (recordingDraft) return;
  const input = $('route-file') as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  if (!file) return;
  try {
    importMaps(await file.text());
    route = loadMap(mapIndex);
    renderRoute();
    $('route-status').textContent = 'Five maps imported.';
  } catch (error) {
    $('route-status').textContent = `Import failed: ${String(error instanceof Error ? error.message : error)}`;
  }
};

async function sendAll(commands: ReturnType<typeof Cmds.alive>[]): Promise<boolean> {
  for (const command of commands) {
    if (cancelStart) return false;
    if ((await brick.send(command)) === null && (await brick.send(command)) === null) return false;
  }
  return !cancelStart;
}

function showPosition(active: Runner, map: DndMap) {
  const step = active.step;
  if (step?.op !== 'move') {
    marker.setAttribute('visibility', 'hidden');
    return;
  }
  const a = map.nodes[step.node], b = map.nodes[step.to];
  if (!a || !b) return;
  const full = Math.hypot(b.x - a.x, b.y - a.y) || 1;
  const t = active.phase === 'drive' ? (full - step.px + step.px * active.progress) / full : 0;
  marker.setAttribute('cx', String(a.x - AREA.x0 + (b.x - a.x) * t));
  marker.setAttribute('cy', String(a.y - AREA.y0 + (b.y - a.y) * t));
  marker.setAttribute('visibility', 'visible');
}

async function executeRoute(map: DndMap, label: string) {
  if (runBusy || recordingDraft || brick.state !== 'unlocked' || map.nodes.length < 2) return;
  runBusy = true;
  cancelStart = false;
  runner = undefined;
  runningMap = map;
  refreshLink();
  $('route-status').textContent = `${label}: stopping existing tasks and preparing the brick…`;
  button('stop-route').disabled = false;
  if (label !== 'Route') $('cal-status').textContent = `${label}: preparing…`;
  const setStatus = (message: string) => {
    $('route-status').textContent = message;
    if (label !== 'Route') $('cal-status').textContent = message;
  };
  try {
    await brick.send(Cmds.stopAllTasks());
    await brick.send(Cmds.off('012'));
    const lever = Number(($('lever-cal') as HTMLSelectElement).value) === 1 ? -7 : 7;
    if (!(await sendAll(downloadPlan(lever)))) throw new Error(brick.lastError || 'Program upload failed. Check the connection log.');
    if (cancelStart) return;
    if (!(await sendAll(startCommands(SPEED_POWER[3])))) throw new Error(brick.lastError || 'Brick program did not start.');
    if (cancelStart) return;
    const toolReply = await brick.send(pollTool());
    if (cancelStart) return;
    const active = new Runner({
      cue: () => {},
      brick: (command) => brick.send(command),
      now: () => performance.now(),
      sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    });
    if (toolReply) active.tool = (toolReply[1] | (toolReply[2] << 8)) as Runner['tool'];
    runner = active;
    setStatus(`${label}: running…`);
    let result = false;
    let lap = 0;
    do {
      result = await active.run(plan(map, currentFactors(), lap++));
    } while (result && map.loop && !cancelStart);
    if (!cancelStart) await brick.send(Cmds.off('012'));
    if (active.error) throw new Error(active.error);
    setStatus(cancelStart ? `${label}: stopped.` : result ? `${label}: complete.` : `${label}: stopped.`);
  } catch (error) {
    setStatus(`${label}: ${String(error instanceof Error ? error.message : error)}`);
  } finally {
    runner = undefined;
    runningMap = undefined;
    runBusy = false;
    button('stop-route').disabled = true;
    marker.setAttribute('visibility', 'hidden');
    refreshLink();
  }
}

$('run-route').onclick = () => executeRoute(route, 'Route');
$('stop-route').onclick = async () => {
  if (!runBusy) return;
  cancelStart = true;
  const active = runner;
  $('route-status').textContent = 'Stopping motors…';
  if (active) await active.halt();
  else {
    await brick.send(Cmds.stopAllTasks());
    await brick.send(Cmds.off('012'));
  }
};

// Hand calibration creates temporary geometry and runs through the same protocol runner without saving it as a map.
$('distance-test').onclick = () => {
  const test = emptyMap();
  appendPoint(test, test.nodes[0].x + 100, test.nodes[0].y);
  void executeRoute(test, '1 m check');
};
$('angle-test').onclick = () => {
  const test = emptyMap();
  const { x, y } = test.nodes[0];
  appendPoint(test, x + 30, y);
  appendPoint(test, x + 30, y - 30);
  void executeRoute(test, '90° check');
};
$('apply-distance').onclick = () => {
  const actual = Number(($('actual-distance') as HTMLInputElement).value);
  const commanded = 1;
  if (!Number.isFinite(actual) || actual <= 0) { $('cal-status').textContent = 'Enter a measured distance greater than zero.'; return; }
  ($('pixel-cal') as HTMLInputElement).value = String(Math.round((Number(($('pixel-cal') as HTMLInputElement).value) || DEFAULTS.pixel) * commanded / actual));
  $('cal-status').textContent = 'Travel value calculated. Save it, then repeat the check to confirm.';
  renderRoute();
};
$('apply-angle').onclick = () => {
  const actual = Number(($('actual-angle') as HTMLInputElement).value);
  if (!Number.isFinite(actual) || actual <= 0) { $('cal-status').textContent = 'Enter a measured angle greater than zero.'; return; }
  ($('angle-cal') as HTMLInputElement).value = String(Math.round((Number(($('angle-cal') as HTMLInputElement).value) || DEFAULTS.angle) * 90 / actual));
  $('cal-status').textContent = 'Turn value calculated. Save it, then repeat the check to confirm.';
  renderRoute();
};

function loadCalibration() {
  ($('pixel-cal') as HTMLInputElement).value = String(Flags.getOr('OpenMaster.Calibration.PixelToTacho', DEFAULTS.pixel));
  ($('angle-cal') as HTMLInputElement).value = String(Flags.getOr('OpenMaster.Calibration.AngleToTacho', DEFAULTS.angle));
  ($('turn-cal') as HTMLInputElement).value = String(Flags.getOr('OpenMaster.Calibration.TachoTurn', DEFAULTS.turn));
  ($('lever-cal') as HTMLSelectElement).value = String(Flags.getOr('OpenMaster.Calibration.Lever', DEFAULTS.lever));
}
$('save-calibration').onclick = () => {
  const pixel = Number(($('pixel-cal') as HTMLInputElement).value), angle = Number(($('angle-cal') as HTMLInputElement).value), turn = Number(($('turn-cal') as HTMLInputElement).value), lever = Number(($('lever-cal') as HTMLSelectElement).value);
  if (!Number.isFinite(pixel) || pixel < 1 || !Number.isFinite(angle) || angle < 1 || !Number.isFinite(turn) || turn < 0 || ![0, 1].includes(lever)) {
    $('cal-status').textContent = 'Use positive travel and angle values, a nonnegative turn override, and a tool direction.';
    return;
  }
  Flags.set('OpenMaster.Calibration.PixelToTacho', Math.round(pixel));
  Flags.set('OpenMaster.Calibration.AngleToTacho', Math.round(angle));
  Flags.set('OpenMaster.Calibration.TachoTurn', Math.round(turn));
  Flags.set('OpenMaster.Calibration.Lever', lever);
  $('cal-status').textContent = 'Calibration saved for subsequent route runs.';
  renderRoute();
};
$('reset-calibration').onclick = () => {
  Object.entries(DEFAULTS).forEach(([name, value]) => Flags.set(`OpenMaster.Calibration.${name === 'pixel' ? 'PixelToTacho' : name === 'angle' ? 'AngleToTacho' : name === 'turn' ? 'TachoTurn' : 'Lever'}`, value));
  loadCalibration();
  renderRoute();
  $('cal-status').textContent = 'Default calibration restored.';
};

function renderProgress(_now: number) {
  const active = runner;
  if (active && runningMap) showPosition(active, runningMap);
  requestAnimationFrame(renderProgress);
}
void requestAnimationFrame(renderProgress);

// Save the map before switching and initialize the no-assets view.
($('map-select') as HTMLSelectElement).value = String(mapIndex + 1);
loadCalibration();
renderRoute();
refreshLink();
if ('serviceWorker' in navigator && !import.meta.env.DEV) void navigator.serviceWorker.register('sw.js').catch(() => {});
