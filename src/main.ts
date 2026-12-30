import { Game, Scene, WIDTH } from './engine/game';
import { Area15 } from './scenes/area15';
import { City } from './scenes/city';
import { Garage } from './scenes/garage';
import { CommandCentre } from './scenes/command';
import { ColosseumNav } from './scenes/colosseum-nav';
import { Colosseum } from './scenes/colosseum';
import { SpacePort } from './scenes/spaceport';
import { Area15Nav } from './scenes/area15-nav';
import { Tower } from './scenes/tower';
import { Intro, Extro } from './scenes/intro';
import { Menu } from './scenes/menu';
import { modernFeatures } from './engine/features';
import { Cmds } from './brick/protocol';
import { EVENTS, exportMaps, importMaps, loadMap, plan, factors } from './area15/dnd';
import { Flags } from './engine/flags';
import { DrawDrive } from './area15/drawdrive';
import { NoGameError } from './engine/assets';
import { mountImporter } from './import/ui';

const game = new Game(document.getElementById('screen')!);
const statusEl = document.getElementById('brick-status')!;
const connectBtn = document.getElementById('connect') as HTMLButtonElement;
const unlockBtn = document.getElementById('unlock') as HTMLButtonElement;
const logEl = document.getElementById('log')!;
if (modernFeatures) document.body.classList.add('modern');
interface InstallPrompt extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}
const installButton = document.getElementById('install-app') as HTMLButtonElement;
if ('serviceWorker' in navigator && !import.meta.env.DEV) {
  void navigator.serviceWorker.register('sw.js').catch((e) => game.brick.log(`offline support unavailable: ${String(e)}`));
  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    const promptEvent = event as InstallPrompt;
    installButton.hidden = false;
    installButton.onclick = async () => {
      await promptEvent.prompt();
      const choice = await promptEvent.userChoice;
      if (choice.outcome === 'accepted') installButton.hidden = true;
    };
  });
  window.addEventListener('appinstalled', () => { installButton.hidden = true; });
}
const modernToggle = document.getElementById('modern-toggle') as HTMLButtonElement;
modernToggle.textContent = modernFeatures ? 'Tools: on' : 'Tools: off';
modernToggle.setAttribute('aria-pressed', String(modernFeatures));
modernToggle.onclick = () => {
  try {
    localStorage.setItem('openmaster.modern', modernFeatures ? '0' : '1');
  } catch {
    /* the URL flag remains available when storage is unavailable */
  }
  location.reload();
};
const fullscreen = document.getElementById('fullscreen') as HTMLButtonElement;
fullscreen.onclick = async () => {
  if (document.fullscreenElement) await document.exitFullscreen();
  else await document.getElementById('screen')?.requestFullscreen();
};

game.brick.log = (m) => {
  logEl.textContent = `${new Date().toLocaleTimeString()} ${m}\n` + logEl.textContent;
};
const refresh = () => {
  statusEl.textContent = game.brick.supported ? game.brick.state : 'Web Serial not supported (use Chrome or Edge)';
  connectBtn.disabled = !game.brick.supported || game.brick.state !== 'disconnected';
  unlockBtn.textContent = game.brick.state === 'unlocked' ? 'Brick unlocked ✓' : 'Unlock brick';
  unlockBtn.disabled = game.brick.state === 'disconnected' || game.brick.state === 'unlocked';
  const reconnectBtn = document.getElementById('reconnect') as HTMLButtonElement;
  reconnectBtn.hidden = !modernFeatures || game.brick.state !== 'disconnected';
  const ready = game.brick.state === 'unlocked';
  const calibrating = document.getElementById('modern-panel')?.dataset.calibrating === 'true';
  const distanceStatus = document.getElementById('guide-run-distance-status');
  const angleStatus = document.getElementById('guide-run-angle-status');
  if (!calibrating && distanceStatus) distanceStatus.textContent = ready ? 'Ready: requires a clear 1 m lane.' : 'Connect and unlock the brick first. Saved maps are preserved.';
  if (!calibrating && angleStatus) angleStatus.textContent = ready ? 'Ready: clear a 30 cm approach and a 30 cm exit.' : 'Connect and unlock the brick first. Saved maps are preserved.';
  const runDistance = document.getElementById('guide-run-distance') as HTMLButtonElement | null;
  const runAngle = document.getElementById('guide-run-angle') as HTMLButtonElement | null;
  if (runDistance) runDistance.disabled = !ready || calibrating;
  if (runAngle) runAngle.disabled = !ready || calibrating;
};
game.brick.onStateChange = refresh;
if (game.brick.supported) {
  const serial = (navigator as unknown as { serial: EventTarget }).serial;
  serial.addEventListener('disconnect', (event) => {
    game.brick.handlePortDisconnect((event as Event & { port?: unknown }).port);
    refresh();
  });
}
connectBtn.onclick = async () => {
  try {
    await game.brick.connect();
  } catch (e) {
    game.brick.log(String(e));
  }
  refresh();
};
const reconnectBtn = document.getElementById('reconnect') as HTMLButtonElement;
reconnectBtn.onclick = async () => {
  reconnectBtn.disabled = true;
  try {
    const reconnected = await game.brick.reconnect();
    if (reconnected) game.brick.log('tower reconnected; unlock the brick before driving');
  } catch (e) {
    game.brick.log(`reconnect failed: ${String(e)}; use Connect to choose the tower port again`);
  } finally {
    reconnectBtn.disabled = false;
    refresh();
  }
};
unlockBtn.onclick = async () => {
  unlockBtn.disabled = true;
  unlockBtn.textContent = 'Unlocking…';
  await game.brick.unlock();
  refresh();
};

// Opt-in modern diagnostics. These controls are deliberately absent in legacy mode.
if (modernFeatures) {
  const tabs = [...document.querySelectorAll<HTMLButtonElement>('[data-tool]')];
  const updateRoutePreview = () => {
    const index = Math.max(0, Math.min(4, Flags.getOr('Area15.MapNumber', 0)));
    const map = loadMap(index);
    const steps = plan(map, factors());
    const moves = steps.filter((s): s is Extract<(typeof steps)[number], { op: 'move' }> => s.op === 'move');
    const distance = moves.reduce((sum, s) => sum + Math.abs(s.px), 0) / 100;
    const turns = moves.filter((s) => Math.abs(s.deg) >= 1).length;
    const events = map.nodes.filter((n) => n.type >= 0 && n.type < EVENTS.length);
    document.getElementById('route-preview-name')!.textContent = `Map ${index + 1}`;
    document.getElementById('route-preview-state')!.textContent = map.loop ? 'Repeats until stopped' : map.nodes.length > 1 ? 'One pass' : 'No route yet';
    document.getElementById('route-distance')!.textContent = `${distance.toFixed(1)} m`;
    document.getElementById('route-turns')!.textContent = String(turns);
    document.getElementById('route-events')!.textContent = String(events.length);
    document.getElementById('route-preview-detail')!.textContent = map.nodes.length > 1
      ? `${map.nodes.length - 1 + (map.loop ? 1 : 0)} path segments · ${events.map((n) => EVENTS[n.type]).join(', ') || 'no tool events'}`
      : 'Add route points in Draw’n’Drive to see a preview.';
  };
  const selectTool = (selected: HTMLButtonElement) => {
    for (const tab of tabs) {
      const active = tab === selected;
      tab.setAttribute('aria-selected', String(active));
      tab.tabIndex = active ? 0 : -1;
      document.getElementById(tab.dataset.tool!)!.hidden = !active;
    }
  };
  tabs.forEach((tab, i) => {
    tab.onclick = () => { selectTool(tab); if (tab.dataset.tool === 'route-tools') updateRoutePreview(); };
    tab.onkeydown = (e) => {
      const next = e.key === 'ArrowRight' ? (i + 1) % tabs.length : e.key === 'ArrowLeft' ? (i + tabs.length - 1) % tabs.length : e.key === 'Home' ? 0 : e.key === 'End' ? tabs.length - 1 : -1;
      if (next < 0) return;
      e.preventDefault();
      e.stopPropagation();
      selectTool(tabs[next]);
      if (tabs[next].dataset.tool === 'route-tools') updateRoutePreview();
      tabs[next].focus();
    };
  });
  window.addEventListener('focus', updateRoutePreview);
  const diagnosticVerdict = document.getElementById('diagnostic-verdict')!;
  const diagnosticDetail = document.getElementById('diagnostic-detail')!;
  const setDiagnostic = (verdict: string, detail: string) => {
    diagnosticVerdict.textContent = verdict;
    diagnosticDetail.textContent = detail;
  };
  window.addEventListener('online', () => setDiagnostic('Online', 'The connection is back. Previously opened game assets remain cached.'));
  window.addEventListener('offline', () => setDiagnostic('Offline mode', 'The app shell and previously opened game assets are available. Connect the tower locally to use the brick.'));
  const diagnose = document.getElementById('diagnose') as HTMLButtonElement;
  const safeStop = document.getElementById('safe-stop') as HTMLButtonElement;
  const exportRoutes = document.getElementById('export-routes') as HTMLButtonElement;
  const importRoutes = document.getElementById('import-routes') as HTMLButtonElement;
  const routeFile = document.getElementById('route-file') as HTMLInputElement;
  const calPixel = document.getElementById('cal-pixel') as HTMLInputElement;
  const calAngle = document.getElementById('cal-angle') as HTMLInputElement;
  const calTurn = document.getElementById('cal-turn') as HTMLInputElement;
  const calLever = document.getElementById('cal-lever') as HTMLSelectElement;
  const saveCalibration = document.getElementById('save-calibration') as HTMLButtonElement;
  const resetCalibration = document.getElementById('reset-calibration') as HTMLButtonElement;
  const guideDistanceCommanded = document.getElementById('guide-distance-commanded') as HTMLInputElement;
  const guideDistanceActual = document.getElementById('guide-distance-actual') as HTMLInputElement;
  const guideCalcDistance = document.getElementById('guide-calc-distance') as HTMLButtonElement;
  const guideAngleCommanded = document.getElementById('guide-angle-commanded') as HTMLInputElement;
  const guideAngleActual = document.getElementById('guide-angle-actual') as HTMLInputElement;
  const guideCalcAngle = document.getElementById('guide-calc-angle') as HTMLButtonElement;
  const guideRunDistance = document.getElementById('guide-run-distance') as HTMLButtonElement;
  const guideRunAngle = document.getElementById('guide-run-angle') as HTMLButtonElement;
  const guideRunDistanceStatus = document.getElementById('guide-run-distance-status')!;
  const guideRunAngleStatus = document.getElementById('guide-run-angle-status')!;
  let activeRunStatus: HTMLElement | undefined;
  const stopCalibrationRun = document.getElementById('stop-calibration-run') as HTMLButtonElement;
  const defaults = { pixel: 595, angle: 55, turn: 0, lever: 0 };
  const loadCalibration = () => {
    calPixel.value = String(Flags.getOr('OpenMaster.Calibration.PixelToTacho', defaults.pixel));
    calAngle.value = String(Flags.getOr('OpenMaster.Calibration.AngleToTacho', defaults.angle));
    calTurn.value = String(Flags.getOr('OpenMaster.Calibration.TachoTurn', defaults.turn));
    calLever.value = String(Flags.getOr('OpenMaster.Calibration.Lever', defaults.lever));
  };
  loadCalibration();
  diagnose.onclick = async () => {
    diagnose.disabled = true;
    setDiagnostic('Checking…', 'Sending an alive request, reading battery voltage, and checking unlock state.');
    try {
      if (game.brick.state === 'disconnected') {
        setDiagnostic('Not connected', 'Click Connect and choose the CyberMaster tower port first.');
        return;
      }
      const alive = await game.brick.alive();
      const battery = await game.brick.battery();
      const unlocked = game.brick.state === 'unlocked' || (await game.brick.unlock());
      const voltage = battery === null ? 'Battery reading unavailable.' : `${(battery / 1000).toFixed(2)} V measured at the brick.`;
      if (alive && unlocked) setDiagnostic('Ready', `Tower link is working. ${voltage} You can drive or start a route.`);
      else if (!alive) setDiagnostic('No response', 'The serial port opened, but the brick did not answer. Check power, tower placement, and COM port.');
      else setDiagnostic('Unlock failed', `The brick answered but did not accept the unlock handshake. ${voltage}`);
    } catch (e) {
      setDiagnostic('Check failed', String(e instanceof Error ? e.message : e));
    } finally {
      diagnose.disabled = false;
      refresh();
    }
  };
  safeStop.onclick = async () => {
    safeStop.disabled = true;
    setDiagnostic('Stopping…', 'Sending stop and motor-off commands.');
    try {
      if (game.brick.state === 'disconnected') throw new Error('connect the tower first');
      await game.brick.send(Cmds.stopAllTasks());
      await game.brick.send(Cmds.off('012'));
      setDiagnostic('Motors stopped', 'Tasks were stopped and motors 0, 1, and 2 were switched off.');
    } catch (e) {
      setDiagnostic('Stop failed', String(e instanceof Error ? e.message : e));
    } finally {
      safeStop.disabled = false;
    }
  };
  exportRoutes.onclick = () => {
    const blob = new Blob([exportMaps()], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'openmaster-routes.json';
    a.click();
    URL.revokeObjectURL(url);
    setDiagnostic('Routes exported', 'The five local maps were saved as openmaster-routes.json.');
  };
  importRoutes.onclick = () => routeFile.click();
  routeFile.onchange = async () => {
    const file = routeFile.files?.[0];
    routeFile.value = '';
    if (!file) return;
    try {
      importMaps(await file.text());
      setDiagnostic('Routes imported', 'The maps are saved locally. Revisit Area 15 to load them.');
    } catch (e) {
      setDiagnostic('Import failed', String(e instanceof Error ? e.message : e));
    }
  };
  saveCalibration.onclick = () => {
    const pixel = Number(calPixel.value), angle = Number(calAngle.value), turn = Number(calTurn.value), lever = Number(calLever.value);
    if (!Number.isFinite(pixel) || pixel < 1 || !Number.isFinite(angle) || angle < 1 || !Number.isFinite(turn) || turn < 0 || ![0, 1].includes(lever)) {
      setDiagnostic('Invalid calibration', 'Use positive numeric values and choose a tool direction.');
      return;
    }
    Flags.set('OpenMaster.Calibration.PixelToTacho', Math.round(pixel));
    Flags.set('OpenMaster.Calibration.AngleToTacho', Math.round(angle));
    Flags.set('OpenMaster.Calibration.TachoTurn', Math.round(turn));
    Flags.set('OpenMaster.Calibration.Lever', lever);
    setDiagnostic('Calibration saved', 'The values apply to the next physical Draw’n’Drive run.');
  };
  resetCalibration.onclick = () => {
    Flags.set('OpenMaster.Calibration.PixelToTacho', defaults.pixel);
    Flags.set('OpenMaster.Calibration.AngleToTacho', defaults.angle);
    Flags.set('OpenMaster.Calibration.TachoTurn', defaults.turn);
    Flags.set('OpenMaster.Calibration.Lever', defaults.lever);
    loadCalibration();
    setDiagnostic('Calibration reset', 'The original disc values are restored.');
  };
  guideCalcDistance.onclick = () => {
    const commanded = Number(guideDistanceCommanded.value), actual = Number(guideDistanceActual.value), old = Number(calPixel.value);
    if (!Number.isFinite(commanded) || commanded <= 0 || !Number.isFinite(actual) || actual <= 0 || !Number.isFinite(old) || old <= 0) {
      setDiagnostic('Missing distance', 'Enter positive commanded and actual distances.');
      return;
    }
    calPixel.value = String(Math.round(old * commanded / actual));
    setDiagnostic('Travel value calculated', 'Review the advanced value, then run the same test again to verify it.');
  };
  let activeCalibration: DrawDrive | undefined;
  let calibrationWasStopped = false;
  let calibrationFrame = 0;
  let lastCalibrationTick = performance.now();
  const showCalibrationProgress = (drive: DrawDrive, status: HTMLElement) => {
    const runner = drive.runner;
    if (!runner) {
      status.textContent = drive.running ? 'Preparing brick program…' : 'Run complete.';
      return;
    }
    const step = runner.step;
    if (step?.op === 'move') {
      status.textContent = `${runner.phase === 'turn' ? 'Turning' : 'Driving'} · ${Math.round(runner.progress * 100)}%`;
    } else if (step?.op === 'wait') status.textContent = 'Route pause…';
    else status.textContent = 'Executing route…';
  };
  const runCalibration = async (kind: 'distance' | 'angle') => {
    if (game.brick.state !== 'unlocked') {
      setDiagnostic('Unlock required', 'Connect and unlock the brick before starting a physical calibration run.');
      return;
    }
    if (activeCalibration) return;
    const drive = new DrawDrive(game);
    const runStatus = kind === 'distance' ? guideRunDistanceStatus : guideRunAngleStatus;
    activeRunStatus = runStatus;
    activeCalibration = drive;
    calibrationWasStopped = false;
    game.externalBrickControl = true;
    document.getElementById('modern-panel')!.dataset.calibrating = 'true';
    stopCalibrationRun.hidden = true;
    guideRunDistance.disabled = true;
    guideRunAngle.disabled = true;
    runStatus.textContent = 'Preparing a temporary route…';
    setDiagnostic('Calibration route starting', 'The game view stays where it is. Keep the model clear of obstacles.');
    try {
      await game.brick.send(Cmds.stopAllTasks());
      await game.brick.send(Cmds.off('012'));
      await drive.load();
      if (activeCalibration !== drive) return;
      drive.prepareCalibrationRoute(kind);
      stopCalibrationRun.hidden = false;
      lastCalibrationTick = performance.now();
      const tick = (now: number) => {
        if (activeCalibration !== drive) return;
        drive.update(Math.min(0.1, (now - lastCalibrationTick) / 1000));
        lastCalibrationTick = now;
        showCalibrationProgress(drive, runStatus);
        calibrationFrame = requestAnimationFrame(tick);
      };
      calibrationFrame = requestAnimationFrame(tick);
      await drive.start();
      if (activeCalibration !== drive) return;
      cancelAnimationFrame(calibrationFrame);
      drive.restoreCalibrationRoute();
      activeCalibration = undefined;
      activeRunStatus = undefined;
      game.externalBrickControl = false;
      game.setCursor(1);
      document.getElementById('modern-panel')!.dataset.calibrating = 'false';
      stopCalibrationRun.hidden = true;
      refresh();
      const result = calibrationWasStopped ? 'Calibration run stopped; the motors were shut down.' : drive.status ? `Calibration run stopped: ${drive.status}` : 'Calibration route complete. Measure the model, enter the result, then calculate the correction.';
      runStatus.textContent = result;
      setDiagnostic(calibrationWasStopped || drive.status ? 'Calibration run stopped' : 'Calibration route complete', result);
    } catch (e) {
      if (activeCalibration === drive) {
        cancelAnimationFrame(calibrationFrame);
        drive.restoreCalibrationRoute();
        activeCalibration = undefined;
        activeRunStatus = undefined;
        game.externalBrickControl = false;
        game.setCursor(1);
        document.getElementById('modern-panel')!.dataset.calibrating = 'false';
        stopCalibrationRun.hidden = true;
        refresh();
        runStatus.textContent = `Run failed: ${String(e instanceof Error ? e.message : e)}`;
      }
    }
  };
  guideRunDistance.onclick = () => runCalibration('distance');
  guideRunAngle.onclick = () => runCalibration('angle');
  stopCalibrationRun.onclick = async () => {
    const drive = activeCalibration;
    if (!drive) return;
    calibrationWasStopped = true;
    stopCalibrationRun.disabled = true;
    if (activeRunStatus) activeRunStatus.textContent = 'Stopping motors…';
    await drive.stopRun();
    stopCalibrationRun.disabled = false;
  };
  refresh();
  guideCalcAngle.onclick = () => {
    const commanded = Number(guideAngleCommanded.value), actual = Number(guideAngleActual.value), old = Number(calAngle.value);
    if (!Number.isFinite(commanded) || commanded <= 0 || !Number.isFinite(actual) || actual <= 0 || !Number.isFinite(old) || old <= 0) {
      setDiagnostic('Missing angle', 'Enter positive commanded and actual angles.');
      return;
    }
    calAngle.value = String(Math.round(old * commanded / actual));
    setDiagnostic('Turn value calculated', 'Review the advanced value, then run the same test again to verify it.');
  };
}
document.addEventListener('visibilitychange', () => {
  if (!modernFeatures || !document.hidden || game.brick.state === 'disconnected') return;
  void game.brick.send(Cmds.stopAllTasks()).then(() => game.brick.send(Cmds.off('012')));
  game.brick.log('modern safety stop: tab hidden');
});
refresh();

// Mute toggle. Defaults to muted in dev builds (handy while testing); the choice is remembered.
const muteBtn = document.getElementById('mute') as HTMLButtonElement;
const MUTE_KEY = 'openmaster.muted';
const applyMute = (m: boolean) => {
  game.assets.setMuted(m);
  muteBtn.textContent = m ? 'Sound: off' : 'Sound: on';
  muteBtn.setAttribute('aria-pressed', String(m));
};
let storedMute: string | null = null;
try {
  storedMute = localStorage.getItem(MUTE_KEY);
} catch {
  /* storage unavailable */
}
applyMute(storedMute === null ? import.meta.env.DEV : storedMute === '1');
muteBtn.onclick = () => {
  applyMute(!game.assets.muted);
  try {
    localStorage.setItem(MUTE_KEY, game.assets.muted ? '1' : '0');
  } catch {
    /* not remembered */
  }
};

// Scene ids as registered by the exe's app object (see README): 1 Intro, 2 Extro, 3 Space Port,
// 4 City, 5 Colosseum Nav, 6 Area 15 cockpit, 7 Colosseum, 8 Area 15 Nav, 9 Garage command,
// 10 Garage Nav, 11 LEGO Tower (handled by the app loop FUN_0045c430).
// Every scene id the exe registers is implemented; anything else lands on a placeholder.
const SCENE_NAMES: Record<number, string> = {};

const city = (): Scene => new City(requestScene);

function requestScene(id: number) {
  switch (id) {
    case 4:
      game.go(city());
      return;
    case 6: // the cockpit; leaving it goes back to Area 15 Nav (EnteredArea15 is set)
      game.go(new Area15(() => requestScene(8)));
      return;
    case 8:
      game.go(new Area15Nav(requestScene));
      return;
    case 11:
      game.go(new Tower(requestScene));
      return;
    case 10:
      game.go(new Garage(requestScene));
      return;
    case 9:
      game.go(new CommandCentre(requestScene));
      return;
    case 5:
      game.go(new ColosseumNav(requestScene));
      return;
    case 7:
      game.go(new Colosseum(requestScene));
      return;
    case 1:
      game.go(new Intro(requestScene));
      return;
    case 2:
      // The original quits after the Extro; here the developer scene picker stands in for the desktop.
      game.go(new Extro(() => game.go(devMenu)));
      return;
    case 3:
      game.go(new SpacePort(requestScene));
      return;
    default:
      game.go(new NotYet(SCENE_NAMES[id] ?? `scene ${id}`, () => game.go(city())));
  }
}

/** Placeholder for scenes that aren't re-implemented yet. */
class NotYet implements Scene {
  constructor(private name: string, private back: () => void) {}
  async enter(): Promise<void> {}
  mouseDown(): void {
    this.back();
  }
  keyDown(): void {
    this.back();
  }
  draw(g: CanvasRenderingContext2D): void {
    g.fillStyle = '#062a2a';
    g.fillRect(0, 0, WIDTH, 480);
    g.fillStyle = '#e0ffff';
    g.textAlign = 'center';
    g.font = 'bold 24px system-ui, sans-serif';
    g.fillText(this.name, WIDTH / 2, 210);
    g.font = '15px system-ui, sans-serif';
    g.fillStyle = '#9cc';
    g.fillText("This scene isn't re-implemented yet. Click to go back.", WIDTH / 2, 250);
  }
}

const has = (p: string) => game.assets.has(p);
const intro = () => new Intro(requestScene);

// Developer scene picker (Esc in the City requests scene 2, which lands here for now).
const devMenu: Menu = new Menu([
  { label: 'City', get available() { return has('city/main.bmp'); }, start: () => game.go(city()) },
  { label: 'Intro', get available() { return has('intro/intro.mov'); }, start: () => game.go(intro()) },
  { label: 'LEGO Tower', get available() { return has('tower/ltentry.mov'); }, start: () => requestScene(11) },
  { label: 'Space Port', get available() { return has('spaceprt/sp0601.bmp'); }, start: () => requestScene(3) },
  { label: 'Extro', get available() { return has('extro/logo.bmp'); }, start: () => requestScene(2) },
  { label: 'Garage', get available() { return has('garage/nav/ga0115.bmp'); }, start: () => requestScene(10) },
  { label: 'Garage Command Centre', get available() { return has('garage/command/inactive.bmp'); }, start: () => requestScene(9) },
  { label: 'Colosseum', get available() { return has('coloseum/nav/conj.bmp'); }, start: () => requestScene(5) },
  { label: 'Area 15', get available() { return has('area15/nav/ar0124.bmp'); }, start: () => requestScene(8) },
  { label: 'Area 15 cockpit', get available() { return has('area15/cfg/main.cfg'); }, start: () => game.go(new Area15(() => game.go(devMenu))) },
]);

/** Browsers keep audio silent until the page is clicked, so the game starts from a button. */
function pressStart(): Promise<void> {
  if (game.assets.ctx.state === 'running') return Promise.resolve();
  return new Promise((resolve) => {
    const cover = document.createElement('button');
    cover.id = 'start-cover';
    cover.type = 'button';
    cover.innerHTML = '<span class="play-ring" aria-hidden="true"></span><strong>Start</strong><span>Click or press Enter</span>';
    screenEl.append(cover);
    cover.focus();
    cover.onclick = () => {
      void game.assets.ctx.resume().catch(() => {});
      cover.remove();
      resolve();
    };
  });
}

const screenEl = document.getElementById('screen')!;
game
  .start({ async enter() {}, draw() {} })
  .then(pressStart)
  .then(() => game.go(has('intro/intro.mov') ? intro() : city()))
  .catch((e) => {
    document.body.classList.add('no-game');
    if (e instanceof NoGameError) {
      screenEl.innerHTML = '<div class="need-disc"><p class="eyebrow">No disc yet</p><h1>Bring your CyberMaster CD-ROM</h1><p>The game runs from your own disc. Import it once and it stays in this browser.</p><div id="importer"></div><p class="muted">Only want to drive the model? <a href="workshop.html">Open the workshop</a> — it needs no disc.</p></div>';
      mountImporter(document.getElementById('importer')!, { onImported: () => location.reload() });
    } else {
      screenEl.innerHTML = '<p class="error"></p>';
      screenEl.querySelector('p')!.textContent = String(e?.message ?? e);
    }
  });

// Dev-only hook for testing: openmaster.go(sceneId) jumps straight to a scene.
if (import.meta.env.DEV) {
  (window as unknown as { openmaster: unknown }).openmaster = { game, go: requestScene };
}
