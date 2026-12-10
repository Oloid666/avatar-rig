// Avatar Rig 播放器：讀 assets/<角色>/rig.json + PNG，用 Canvas 2D 合成。
// 換角色：網址加 ?char=<資料夾名>，不用改程式。
(() => {
  "use strict";

  const SLIDERS = [
    { key: "headX",      label: "頭部左右",   min: -1, max: 1, def: 0 },
    { key: "headY",      label: "頭部上下",   min: -1, max: 1, def: 0 },
    { key: "headZ",      label: "頭部歪斜",   min: -1, max: 1, def: 0 },
    { key: "eyeOpen",    label: "眼睛睜開",   min: 0,  max: 1, def: 1 },
    { key: "mouthOpen",  label: "嘴巴張開",   min: 0,  max: 1, def: 0 },
    { key: "breath",     label: "呼吸強度",   min: 0,  max: 1, def: 0.6 },
    { key: "hair",       label: "頭髮擺動", min: 0, max: 1, def: 0.6 },
    { key: "motion",     label: "動作幅度", min: 0, max: 2, def: 1 },
    { key: "ambient",    label: "房間動態", min: 0, max: 1, def: 0.7 },
  ];
  const EYE_CLOSED_BELOW = 0.2;   // 低於此值換閉眼圖
  const MOUTH_OPEN_ABOVE = 0.3;   // 高於此值換張嘴圖
  const TUNING_DEFAULT = {
    headShift: 14, headDepthShift: 28, headSquash: 0.04,
    parallax: 18, breathPx: 6, breathScale: 0.012, breathPeriod: 3.6,
    hairPeriod: 2.8, blinkMs: 160, blinkMin: 2, blinkMax: 6,
  };

  const params = Object.fromEntries(SLIDERS.map(s => [s.key, s.def]));
  const canvas = document.getElementById("view");
  const ctx = canvas.getContext("2d");
  const msg = document.getElementById("msg");
  const autoBox = document.getElementById("auto");

  let rig = null, tune = null, tuneBase = null, images = {}, introStart = performance.now();
  // 預設＝安全幅度（質感優先）；進階「大動作」＝幅度乘 bigK，圖層接縫會比較容易看出來
  let bigMode = localStorage.getItem("rigBig") === "1";
  function applyMode() {
    if (!tuneBase) return;
    const K = bigMode ? (tuneBase.bigK || 1.8) : 1, t = JSON.parse(JSON.stringify(tuneBase));
    for (const k of ["headShift", "headDepthShift", "parallax", "camOrbit", "camShake", "tiltDeg", "idleHead"]) if (t[k] != null) t[k] *= K;
    if (t.chest) { t.chest.lift *= K; t.chest.swell *= K; }
    if (t.hairPhysics) { t.hairPhysics.push *= K; t.hairPhysics.tiltPush *= K; t.hairPhysics.max = Math.min(5, t.hairPhysics.max * K); }
    t.swayK = K; t.gazeK = bigMode ? 1.5 : 1;
    tune = t;
  }
  let autoT = 0;                       // 自動動畫的時鐘（關掉時凍結）
  let nextBlink = 0, blinkStart = -1;
  const mouse = { x: 0, y: 0, sx: 0, sy: 0 };

  // ---------- UI ----------
  const inputs = {};
  const box = document.getElementById("sliders");
  for (const s of SLIDERS) {
    const row = document.createElement("div");
    row.className = "row";
    row.innerHTML = `<label for="s_${s.key}">${s.label}</label><output></output>
      <input type="range" id="s_${s.key}" min="${s.min}" max="${s.max}" step="0.01">`;
    const input = row.querySelector("input"), out = row.querySelector("output");
    input.addEventListener("input", () => { params[s.key] = +input.value; out.textContent = (+input.value).toFixed(2); });
    inputs[s.key] = { input, out };
    box.appendChild(row);
  }
  function syncUI() {
    for (const s of SLIDERS) {
      inputs[s.key].input.value = params[s.key];
      inputs[s.key].out.textContent = params[s.key].toFixed(2);
    }
  }
  document.getElementById("reset").addEventListener("click", () => {
    for (const s of SLIDERS) params[s.key] = s.def;
    autoBox.checked = true;
    syncUI();
  });
  syncUI();

  // 手機陀螺儀：傾斜手機＝轉動視角（iOS 需按按鈕授權）
  const gyroBtn = document.getElementById("gyro"), gyroMsg = document.getElementById("gyroMsg");
  let gyroOn = false, g0 = null;
  const toastEl = document.getElementById("toast");
  let toastTimer = 0;
  function setGyroMsg(html, ms = 3000) {
    gyroMsg.innerHTML = html;
    if (!toastEl) return;
    toastEl.innerHTML = html; toastEl.classList.toggle("show", !!html);
    clearTimeout(toastTimer);
    if (html) toastTimer = setTimeout(() => toastEl.classList.remove("show"), ms);
    syncTools();
  }
  function onOrient(e) {
    if (e.gamma == null) return;
    if (!g0) g0 = { b: e.beta, g: e.gamma };
    mouse.x = Math.max(-1, Math.min(1, (e.gamma - g0.g) / 18));
    mouse.y = Math.max(-1, Math.min(1, (e.beta - g0.b) / 18));
  }
  if (gyroBtn) gyroBtn.addEventListener("click", async () => {
    if (gyroOn) {
      window.removeEventListener("deviceorientation", onOrient);
      gyroOn = false; mouse.x = mouse.y = 0; gyroBtn.textContent = "開啟陀螺儀"; syncTools(); setGyroMsg(""); return;
    }
    try {
      if (typeof DeviceOrientationEvent === "undefined") throw new Error("這個裝置沒有陀螺儀");
      if (typeof DeviceOrientationEvent.requestPermission === "function") {
        const r = await DeviceOrientationEvent.requestPermission();
        if (r !== "granted") throw new Error("沒有取得權限");
      }
      g0 = null;
      window.addEventListener("deviceorientation", onOrient);
      gyroOn = true; gyroBtn.textContent = "關閉陀螺儀（再按一次）"; syncTools();
      setGyroMsg("陀螺儀已開啟：以按下時的角度為中心");
      setTimeout(() => {
        if (!gyroOn || g0) return;
        const home = window.RIG_HOME;
        setGyroMsg(home && !location.href.startsWith(home)
          ? `這個頁面擋住了陀螺儀，請改開：<a href="${home}" target="_blank" rel="noopener">${home.replace(/^https:\/\//, "")}</a>`
          : "沒有收到陀螺儀資料（裝置可能沒有陀螺儀）", 8000);
      }, 1500);
      if (typeof DeviceMotionEvent !== "undefined" && DeviceMotionEvent.requestPermission) DeviceMotionEvent.requestPermission().catch(() => {});
    } catch (err) { setGyroMsg(`無法使用陀螺儀：${err.message}`); }
  });

  // 手機工具列：代按面板裡的按鈕；「調整」開關底部抽屜
  const panel = document.getElementById("panel");
  function syncTools() {
    for (const b of document.querySelectorAll("#tools [data-proxy]")) {
      const id = b.dataset.proxy;
      if (id === "light") { b.textContent = lightOn ? "關燈" : "開燈"; }
      if (id === "gyro") { b.textContent = gyroOn ? "陀螺儀 開" : "陀螺儀"; b.classList.toggle("on", gyroOn); }
      if (id === "sound") { const on = !!(window.RigSound && RigSound.on); b.textContent = on ? "聲音 開" : "聲音"; b.classList.toggle("on", on); }
      if (id === "jirai") { b.classList.toggle("on", !!jirai); }
    }
  }
  for (const b of document.querySelectorAll("#tools [data-proxy]"))
    b.addEventListener("click", () => { document.getElementById(b.dataset.proxy).click(); syncTools(); });
  const tPanel = document.getElementById("tPanel");
  if (tPanel) tPanel.addEventListener("click", () => {
    panel.classList.toggle("open"); tPanel.classList.toggle("on", panel.classList.contains("open"));
    setTimeout(() => resize(false), 30);
  });
  const closeBtn = document.getElementById("closePanel");
  function closePanel() { panel.classList.remove("open"); if (tPanel) tPanel.classList.remove("on"); resize(false); }
  if (closeBtn) closeBtn.addEventListener("click", closePanel);

  // ---------- 反應動畫與待機小劇場 ----------
  // act：疊加在頭部與眼睛上的「演技」偏移，每幀由 updateAct() 算出
  const act = { hx: 0, hy: 0, tilt: 0, eye: 1, blush: 0, breath: 1, smile: 0, happy: 0, yawn: 0, yan: 0 };
  let love = 70;
  function addLove(v) { love = Math.min(100, love + v); }
  let lastInteract = performance.now() / 1000, nextShow = 0, taps = [], reaction = null, idleShow = null, kick = 0;
  function touched() { lastInteract = performance.now() / 1000; if (idleShow && idleShow.kind === "doze") wake(); else idleShow = null; }
  function react(kind) { reaction = { kind, t0: performance.now() / 1000, side: Math.random() < 0.5 ? -1 : 1 }; }
  function wake() { idleShow = null; react("startle"); kick += 4; }
  const sstep = x => { x = Math.max(0, Math.min(1, x)); return x * x * (3 - 2 * x); };
  const bump = (t, a, b, c, d) => sstep((t - a) / (b - a)) * (1 - sstep((t - c) / (d - c)));   // a→b 漸入，c→d 漸出
  function updateAct(now, dt) {
    const o = { hx: 0, hy: 0, tilt: 0, eye: 1, blush: 0, breath: 1, smile: 0, happy: 0, yawn: 0, yan: 0 };
    // 反應
    if (reaction) {
      const t = now - reaction.t0, sd = reaction.side;
      if (reaction.kind === "pat") {          // 摸頭：閉眼瞇一下、頭往手的方向歪、微微臉紅
        const k = bump(t, 0, 0.25, 1.4, 2.0);
        o.happy = bump(t, 0.05, 0.25, 1.5, 1.9); o.tilt = 0.9 * k * sd; o.hy = 0.25 * k; o.blush = 0.45 * k;
        if (t > 2) reaction = null;
      } else if (reaction.kind === "shy") {   // 連點：害羞，頭轉開低下、臉紅、偷看一眼
        const k = bump(t, 0, 0.35, 3.2, 4.2);
        o.hx = -0.85 * k * sd + 0.5 * bump(t, 1.8, 2.1, 2.5, 2.8) * sd; o.hy = 0.5 * k; o.tilt = -0.8 * k * sd; o.blush = k; o.smile = 0.7 * bump(t, 1.8, 2.1, 2.6, 3.0);
        o.eye = 1 - 0.5 * k;
        if (t > 4.2) reaction = null;
      } else if (reaction.kind === "yandere") {  // 病嬌：眼睛失去光、瞳孔縮小、上半臉陰影、頭慢慢歪到很斜、死盯著你；最後突然恢復成笑臉
        const k = bump(t, 0, 0.9, 6.6, 7.6);
        o.yan = k; o.tilt = 1.45 * sstep(t / 3.5) * (1 - sstep((t - 6.6) / 1)) * reaction.side;
        o.hy = 0.18 * k; o.hx = mouse.sx * 0.45 * k;
        o.happy = bump(t, 7.4, 7.7, 8.5, 9.0); o.blush = 0.5 * o.happy;
        if (t > 0.9 && !reaction.said) { reaction.said = true; whisper(); }
        if (t > 9) reaction = null;
      } else if (reaction.kind === "glance") {  // 閃電後瞄一眼窗外（左上），眨一下再看回來
        const k = bump(t, 0.05, 0.3, 1.4, 2.0);
        o.hx = -0.35 * k; o.hy = -0.2 * k;
        if (t > 1.5 && t < 1.55) tapBlink = performance.now() / 1000;
        if (t > 2.1) reaction = null;
      } else if (reaction.kind === "startle") {  // 嚇醒／被搖：頭猛抬、眼睛睜大
        const k = bump(t, 0, 0.08, 0.5, 1.4);
        o.hy = -0.45 * k; o.tilt = 0.3 * k * sd;
        if (t > 1.4) reaction = null;
      }
    }
    // 好感度（愛心條）：慢慢掉，太久沒理她掉得更快；掉到 0 → 病嬌
    love = Math.max(0, love - dt * (now - lastInteract > 15 ? 1.6 : 0.12));
    if (love <= 0 && !reaction && magicT < 0) { react("yandere"); love = 40; }
    // 待機小劇場：很久沒人碰 → 東張西望／哼歌搖頭／打瞌睡
    const R = rig.react || {}, idleFor = now - lastInteract;
    if (!idleShow && !reaction && magicT < 0 && autoBox.checked) {
      if (idleFor > (R.dozeAfter || 50)) idleShow = { kind: "doze", t0: now };
      else if (idleFor > (R.idleAfter || 25) && now > nextShow) {
        idleShow = { kind: ["look", "hum", "yawn"][Math.floor(Math.random() * 3)], t0: now };
        nextShow = now + 12;                                  // 演完後隔一陣子再演下一段
      }
    }
    if (idleShow) {
      const t = now - idleShow.t0;
      if (idleShow.kind === "look") {          // 東張西望：看左 → 看右 → 回來
        o.hx = -0.8 * bump(t, 0, 0.8, 2.0, 2.6) + 0.8 * bump(t, 2.4, 3.2, 4.4, 5.2); o.hy = -0.15 * bump(t, 0, 1, 4.4, 5.2);
        if (t > 5.4) idleShow = null;
      } else if (idleShow.kind === "yawn") {   // 打呵欠：頭微微後仰、嘴張大、眼角含淚，之後眨一下
        const k = bump(t, 0.2, 0.9, 2.6, 3.4);
        o.yawn = k; o.hy = -0.35 * k; o.tilt = 0.4 * k; o.breath = 1 + 0.8 * k;
        if (t > 3.6 && t < 3.8) tapBlink = performance.now() / 1000;
        if (t > 4) idleShow = null;
      } else if (idleShow.kind === "hum") {    // 哼歌：頭跟著節拍左右歪
        const k = bump(t, 0, 0.8, 5.2, 6);
        o.tilt = 1.1 * k * Math.sin(t * Math.PI * 1.6); o.hx = 0.2 * k * Math.sin(t * Math.PI * 0.8); o.smile = 0.8 * k;
        if (t > 6) idleShow = null;
      } else {                                 // 打瞌睡：眼皮慢慢垂、頭往下點，偶爾驚醒一下又睡回去
        o.yawn = bump(t, 0, 0.7, 2.3, 3.0); o.hy = -0.3 * o.yawn;   // 睡前先打個呵欠
        const ts = Math.max(0, t - 3), k = sstep(ts / 4), nod = ts > 0 && (ts % 9) > 7.8 ? -1 : 0;
        o.eye = nod ? 1 : 1 - k; o.hy += 0.7 * k + nod * 0.6 * k; o.tilt = 0.8 * k; o.breath = 1 + 0.6 * k;
        if (nod && !idleShow.nodded) { kick += 3; idleShow.nodded = true; }
        if (!nod) idleShow.nodded = false;
      }
    }
    const e = 1 - Math.exp(-dt * 6);
    for (const key in o) act[key] += (o[key] - act[key]) * (key === "eye" ? 1 - Math.exp(-dt * 18) : e);
  }

  // ---------- 閃電：偶爾窗外一閃（兩三下不規則的閃），隔一下遠雷讓畫面微震；她會瞄向窗外 ----------
  let boltT = -1, nextBolt = performance.now() / 1000 + 18 + Math.random() * 20, boltSeq = null;
  function lightning() {
    boltT = performance.now() / 1000;
    boltSeq = [[0, 0.07, 0.85], [0.13, 0.2, 0.35], [0.26, 0.34, 1]].map(([a, b, v]) => [a, b, v * (0.7 + Math.random() * 0.3)]);
    nextBolt = boltT + 25 + Math.random() * 40;
    if (window.RigSound) RigSound.thunder(0.7 + Math.random() * 0.8, 0.6 + Math.random() * 0.4);
    if (!lightOn && !reaction && Math.random() < 0.5) setTimeout(() => react("yandere"), 900);
    else if (!reaction && !idleShow && Math.random() < 0.6) setTimeout(() => react("glance"), 250);
  }
  function boltLevel(now) {
    if (boltT < 0) return 0;
    const t = now - boltT;
    if (t > 1.6) { boltT = -1; return 0; }
    let v = 0;
    for (const [a, b, k] of boltSeq) if (t >= a) v = Math.max(v, t < b ? k : k * Math.exp(-(t - b) * 7));
    return v;
  }

  // ---------- 地雷模式、愛心條、耳語、貼紙、訊息泡泡（DOM 疊在畫面上）----------
  let jirai = localStorage.getItem("rigJirai") === "1";
  const loveEl = document.getElementById("love"), whisperEl = document.getElementById("whisper");
  const stage = document.getElementById("stage");
  function whisper() {
    const lines = rig.yandere?.lines || ["……"];
    const text = lines[Math.floor(Math.random() * lines.length)];
    if (!whisperEl) return;
    whisperEl.textContent = ""; whisperEl.classList.add("show");
    let i = 0;
    const tick = () => { whisperEl.textContent = text.slice(0, ++i); if (i < text.length) setTimeout(tick, 140 + Math.random() * 90); };
    tick();
    setTimeout(() => whisperEl.classList.remove("show"), 5200);
  }
  const STICKERS = [
    '<svg viewBox="0 0 40 40"><path d="M20 34C6 25 5 13 12 10c4-2 7 0 8 3 1-3 4-5 8-3 7 3 6 15-8 24z" fill="#ff8fc4" stroke="#fff" stroke-width="2.5" stroke-linejoin="round"/></svg>',
    '<svg viewBox="0 0 40 40"><g transform="rotate(-30 20 20)"><rect x="4" y="13" width="32" height="14" rx="7" fill="#f6d2c4" stroke="#fff" stroke-width="2"/><rect x="14" y="13" width="12" height="14" fill="#ecb9a8"/><circle cx="17" cy="17" r="1" fill="#c98f7d"/><circle cx="23" cy="17" r="1" fill="#c98f7d"/><circle cx="17" cy="23" r="1" fill="#c98f7d"/><circle cx="23" cy="23" r="1" fill="#c98f7d"/></g></svg>',
    '<svg viewBox="0 0 40 40"><path d="M20 3l4 12 13 5-13 5-4 12-4-12-13-5 13-5z" fill="#fff" stroke="#ff9ed0" stroke-width="2" stroke-linejoin="round"/></svg>',
    '<svg viewBox="0 0 40 40"><path d="M20 34C6 25 5 13 12 10c4-2 7 0 8 3 1-3 4-5 8-3 7 3 6 15-8 24z" fill="#2a1b2e" stroke="#ff8fc4" stroke-width="2.5" stroke-linejoin="round"/><path d="M20 13l-3 7 4 2-3 7" stroke="#ff8fc4" stroke-width="2" fill="none"/></svg>',
  ];
  function sticker(x, y) {
    const r = stage.getBoundingClientRect(), d = document.createElement("div");
    d.className = "sticker"; d.innerHTML = STICKERS[Math.floor(Math.random() * STICKERS.length)];
    d.style.left = `${x - r.left}px`; d.style.top = `${y - r.top}px`;
    d.style.setProperty("--rot", `${(Math.random() - 0.5) * 50}deg`);
    stage.appendChild(d); setTimeout(() => d.remove(), 1700);
  }
  // 訊息泡泡：地雷模式時偶爾跳出（打字中 → 訊息 → 有時收回）
  const chatEl = document.getElementById("chat");
  function chatOnce() {
    if (!jirai || !chatEl || !rig?.jirai?.messages) return;
    const lines = rig.jirai.messages, text = lines[Math.floor(Math.random() * lines.length)];
    const b = document.createElement("div"); b.className = "bubble typing"; b.innerHTML = "<i></i><i></i><i></i>";
    chatEl.appendChild(b);
    setTimeout(() => { b.classList.remove("typing"); b.textContent = text; }, 1300);
    if (Math.random() < 0.35) setTimeout(() => { b.classList.add("recalled"); b.textContent = "訊息已收回"; }, 4200);
    setTimeout(() => { b.classList.add("out"); setTimeout(() => b.remove(), 600); }, 6200);
    while (chatEl.children.length > 3) chatEl.firstChild.remove();
  }
  (function chatLoop() { setTimeout(() => { chatOnce(); chatLoop(); }, 16000 + Math.random() * 20000); })();
  function setJirai(v) {
    jirai = v; localStorage.setItem("rigJirai", v ? "1" : "0");
    document.body.classList.toggle("jirai", v); syncTools();
    if (v) setTimeout(chatOnce, 1500);
  }
  document.body.classList.toggle("jirai", jirai);
  const jiraiBtn = document.getElementById("jirai"), soundBtn = document.getElementById("sound"), yanBtn = document.getElementById("yanBtn");
  if (jiraiBtn) jiraiBtn.addEventListener("click", () => setJirai(!jirai));
  if (yanBtn) yanBtn.addEventListener("click", () => { touched(); react("yandere"); });
  if (soundBtn) soundBtn.addEventListener("click", () => {
    if (!window.RigSound) return;
    if (RigSound.on) RigSound.stop(); else RigSound.start();
    syncTools();
  });
  function updateLove() { if (loveEl) loveEl.style.setProperty("--love", `${love}%`); }

  // 測試用：在主控台 rigDebug.idle("yawn") 直接播某段小劇場
  window.rigDebug = { yandere: () => react("yandere"), love: v => { love = v; }, idle: k => { idleShow = { kind: k, t0: performance.now() / 1000 }; }, react, lightning: () => lightning() };

  // 搖手機：頭髮大甩一下、嚇一跳（Android 直接可用；iOS 跟陀螺儀一起要權限）
  let lastShake = 0, thunder = 0, glitchT = -9, nextGlitch = 0;
  window.addEventListener("devicemotion", e => {
    const a = e.acceleration || {}, m = Math.hypot(a.x || 0, a.y || 0, a.z || 0);
    const now = performance.now() / 1000;
    if (m > 16 && now - lastShake > 1.2) { lastShake = now; kick += (a.x || 1) > 0 ? 8 : -8; touched(); react("startle"); }
  });

  // 點一下：點到燈＝開關燈，點別的地方＝眨眼
  let flickT = -9, nextFlick = performance.now() / 1000 + 20;
  let lightOn = true, lightLevel = 1, switchT = -1, tapBlink = -1, down = null;
  const lightBtn = document.getElementById("light");
  function toggleLight() {
    lightOn = !lightOn; switchT = performance.now() / 1000;
    if (lightBtn) lightBtn.textContent = lightOn ? "關燈" : "開燈";
    syncTools();
  }
  if (lightBtn) lightBtn.addEventListener("click", toggleLight);
  const bigBox = document.getElementById("big"), bigWarn = document.getElementById("bigWarn");
  if (bigBox) {
    bigBox.checked = bigMode; bigWarn.hidden = !bigMode;
    bigBox.addEventListener("change", () => {
      bigMode = bigBox.checked; localStorage.setItem("rigBig", bigMode ? "1" : "0");
      bigWarn.hidden = !bigMode; applyMode(); touched();
    });
  }
  const magicBtn = document.getElementById("magic");
  if (magicBtn) magicBtn.addEventListener("click", startMagic);
  syncTools();
  // 拖曳轉視角：手指（或按住滑鼠）左右滑＝轉房間；放開後停一下再慢慢回正
  let drag = null, releasedAt = -1;
  canvas.addEventListener("pointerdown", e => {
    touched();
    down = { x: e.clientX, y: e.clientY, t: performance.now() };
    if (!gyroOn) drag = { x: e.clientX, y: e.clientY, mx: mouse.x, my: mouse.y };
    canvas.setPointerCapture(e.pointerId);
  });
  canvas.addEventListener("pointercancel", () => { drag = null; });
  canvas.addEventListener("pointerup", e => {
    if (drag) { drag = null; releasedAt = performance.now() / 1000; }
    if (panel.classList.contains("open") && window.matchMedia("(max-width: 700px)").matches) { closePanel(); down = null; return; }
    if (!down || !rig) return;
    const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y), dur = performance.now() - down.t;
    down = null;
    if (moved > 12 || dur > 400) return;              // 拖曳不算點擊
    const r = canvas.getBoundingClientRect(), dpr = window.devicePixelRatio || 1;
    const ix = ((e.clientX - r.left) * dpr - view.ox) / view.s, iy = ((e.clientY - r.top) * dpr - view.oy) / view.s;
    const hit = (rig.ambient?.lights || []).some(L => Math.hypot(ix - L.x, iy - L.y) < Math.max(70, L.r * 0.7));
    touched();
    if (hit) { toggleLight(); return; }
    if (reaction && reaction.kind === "startle" && performance.now() / 1000 - reaction.t0 < 0.8) return;   // 這一下是把她叫醒
    const now = performance.now() / 1000, H = rig.react?.head;
    if (jirai) sticker(e.clientX, e.clientY);
    taps = taps.filter(t => now - t < 2.5); taps.push(now);
    if (taps.length >= 6 && magicT < 0) { react("yandere"); taps = []; return; }   // 點太多下＝病嬌
    if (taps.length === 3 && now - taps[0] < 1.6) { react("shy"); kick += 2; addLove(6); return; }  // 連點三下＝害羞
    if (taps.length > 3) { kick += 1; return; }
    if (H && Math.hypot(ix - H[0], iy - H[1]) < H[2]) { react("pat"); kick += 1.5; addLove(14); return; }  // 點頭＝摸頭
    tapBlink = now; kick += 1; addLove(2);
  });

  window.addEventListener("pointermove", e => {
    if (gyroOn) return;
    if (drag) {
      const r = canvas.getBoundingClientRect();
      mouse.x = Math.max(-1, Math.min(1, drag.mx + (e.clientX - drag.x) / (r.width * 0.45)));
      mouse.y = Math.max(-1, Math.min(1, drag.my + (e.clientY - drag.y) / (r.height * 0.6)));
      return;
    }
    if (e.pointerType !== "mouse") return;    // 觸控只在拖曳時轉視角
    if (Math.abs(e.movementX) + Math.abs(e.movementY) > 2) lastInteract = performance.now() / 1000;
    const r = canvas.getBoundingClientRect();
    mouse.x = Math.max(-1, Math.min(1, ((e.clientX - r.left) / r.width) * 2 - 1));
    mouse.y = Math.max(-1, Math.min(1, ((e.clientY - r.top) / r.height) * 2 - 1));
  });

  // ---------- 載入 ----------
  // 角色：?char=名字 或 #名字；發布版可用 window.RIG_DEFAULT / window.RIG_ASSETS 指定預設與素材路徑
  // 網址片段可能被別的程式加料（例如 iOS 開啟時的 #no_universal_links），讀不到就退回預設角色
  const fallbackChar = window.RIG_DEFAULT || "demo";
  let charName = new URLSearchParams(location.search).get("char")
    || decodeURIComponent(location.hash.slice(1)) || fallbackChar;
  let base = "";
  const baseOf = n => `${window.RIG_ASSETS || "../assets/"}${encodeURIComponent(n)}/`;

  function loadImage(src) {
    return new Promise(res => {
      const im = new Image();
      im.onload = () => res(im);
      im.onerror = () => { console.warn("缺圖：", src); res(null); };
      im.src = src;
    });
  }

  if (window.RIG_VERSION) document.getElementById("ver").textContent = `版本 ${window.RIG_VERSION}`;

  async function load() {
    const tryLoad = async n => {
      const r = await fetch(baseOf(n) + "rig.json", { cache: "no-store" });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return r.json();
    };
    try {
      rig = await tryLoad(charName);
    } catch (e) {
      if (charName === fallbackChar) { msg.textContent = `讀不到 ${baseOf(charName)}rig.json（${e.message}）`; return; }
      console.warn(`找不到角色「${charName}」，改用 ${fallbackChar}`);
      charName = fallbackChar;
      try { rig = await tryLoad(charName); }
      catch (e2) { msg.textContent = `讀不到 ${baseOf(charName)}rig.json（${e2.message}）`; return; }
    }
    base = baseOf(charName);
    tuneBase = JSON.parse(JSON.stringify({ ...TUNING_DEFAULT, ...(rig.tuning || {}) }));
    applyMode();
    document.getElementById("charName").textContent = `角色：${rig.name || charName}`;
    const loaded = await Promise.all(rig.parts.map(p => loadImage(base + p.file)));
    rig.parts.forEach((p, i) => { images[p.id] = loaded[i]; });
    resize();
    introStart = performance.now();
    lightOn = false; lightLevel = 0.15;                   // 開場先暗，0.7 秒後燈閃一下亮起
    setTimeout(() => { if (!lightOn) toggleLight(); }, 700);
    const intro = document.getElementById("intro");
    if (intro) {
      intro.querySelector("b").textContent = rig.title || rig.name || charName;
      setTimeout(() => intro.classList.add("show"), 900);
      setTimeout(() => intro.classList.remove("show"), 4600);
    }
    requestAnimationFrame(frame);
  }

  // ---------- 畫布 ----------
  let view = { s: 1, ox: 0, oy: 0 }, viewTarget = null;
  function resize(snap = true) {
    const dpr = Math.min(window.devicePixelRatio || 1, [3, 1.5, 1.1][perfLevel || 0]);
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
    }
    if (!rig) return;
    const [cw, ch] = rig.canvas;
    // 手機抽屜打開時，圖縮到抽屜上方的空間（不被拉桿蓋住）
    const sheet = panelOpenMobile() ? panel.getBoundingClientRect().height : 0;
    const top = sheet ? 56 : 0, avail = h - sheet - top;
    const s = Math.min(w / cw, avail / ch) * (sheet ? 0.98 : 0.94) * dpr;
    viewTarget = { s, ox: (canvas.width - cw * s) / 2, oy: top * dpr + (avail * dpr - ch * s) / 2 };
    if (snap) view = { ...viewTarget };
    buildDecor();
  }
  // 畫面外圍：模糊放大的房間當背板（像音樂 App 的封面背景）＋圖片陰影；圖片上：暗角
  let backCv = null, vigCv = null, grainCv = null;
  function buildDecor() {
    if (!rig || !images[rig.parts[0].id]) return;
    const W = canvas.width, H = canvas.height, bgIm = images[rig.parts[0].id];
    backCv = document.createElement("canvas"); backCv.width = W; backCv.height = H;
    const b = backCv.getContext("2d");
    const tiny = document.createElement("canvas"); tiny.width = 24; tiny.height = Math.round(24 * bgIm.height / bgIm.width);
    tiny.getContext("2d").drawImage(bgIm, 0, 0, tiny.width, tiny.height);       // 縮到很小再放大＝便宜的大模糊
    const sc = Math.max(W / tiny.width, H / tiny.height) * 1.15;
    b.imageSmoothingQuality = "high";
    b.drawImage(tiny, (W - tiny.width * sc) / 2, (H - tiny.height * sc) / 2, tiny.width * sc, tiny.height * sc);
    b.fillStyle = "rgba(14,10,22,0.62)"; b.fillRect(0, 0, W, H);
    const rw = rig.canvas[0] * viewTarget.s, rh = rig.canvas[1] * viewTarget.s, rad = 14 * (window.devicePixelRatio || 1);
    b.shadowColor = "rgba(0,0,0,0.6)"; b.shadowBlur = 40 * (window.devicePixelRatio || 1); b.shadowOffsetY = 10;
    b.fillStyle = "#000"; roundRectPath(b, viewTarget.ox, viewTarget.oy, rw, rh, rad); b.fill();
    // 暗角
    vigCv = document.createElement("canvas"); vigCv.width = Math.ceil(rw); vigCv.height = Math.ceil(rh);
    const v = vigCv.getContext("2d"), g = v.createRadialGradient(rw / 2, rh * 0.42, Math.min(rw, rh) * 0.35, rw / 2, rh * 0.45, Math.hypot(rw, rh) * 0.62);
    g.addColorStop(0, "rgba(8,5,16,0)"); g.addColorStop(1, `rgba(8,5,16,${rig.decor?.vignette ?? 0.5})`);
    v.fillStyle = g; v.fillRect(0, 0, rw, rh);
    // 底片顆粒
    if (!grainCv) {
      grainCv = document.createElement("canvas"); grainCv.width = grainCv.height = 160;
      const gc = grainCv.getContext("2d"), d = gc.createImageData(160, 160);
      for (let i = 0; i < d.data.length; i += 4) { const n = 128 + (Math.random() - 0.5) * 255; d.data[i] = d.data[i + 1] = d.data[i + 2] = n; d.data[i + 3] = 255; }
      gc.putImageData(d, 0, 0);
    }
  }
  function viewMoving() {
    return viewTarget && (Math.abs(view.s - viewTarget.s) > 1e-3 || Math.abs(view.oy - viewTarget.oy) > 0.5);
  }
  function roundRectPath(c, x, y, w, h, r) {
    c.beginPath();
    if (c.roundRect) c.roundRect(x, y, w, h, r); else c.rect(x, y, w, h);
  }
  function panelOpenMobile() {
    return panel.classList.contains("open") && window.matchMedia("(max-width: 700px)").matches;
  }
  window.addEventListener("resize", () => resize(true));

  // ---------- 動畫 ----------
  function blinkFactor() {
    if (act.yan > 0.3) return 1;            // 病嬌：瞪著你，不眨眼
    if (tapBlink >= 0) {
      const p = (performance.now() / 1000 - tapBlink) * 1000 / tune.blinkMs;
      if (p < 1) return Math.abs(1 - 2 * p);
      tapBlink = -1;
    }
    if (!autoBox.checked) return 1;
    if (blinkStart < 0 && autoT >= nextBlink) blinkStart = autoT;
    if (blinkStart < 0) return 1;
    const p = (autoT - blinkStart) * 1000 / tune.blinkMs;
    if (p >= 1) {
      blinkStart = -1;
      nextBlink = autoT + tune.blinkMin + Math.random() * (tune.blinkMax - tune.blinkMin);
      return 1;
    }
    return Math.abs(1 - 2 * p);      // 1 → 0 → 1
  }

  function scaleAround(px, py, sx, sy) {
    ctx.translate(px, py); ctx.scale(sx, sy); ctx.translate(-px, -py);
  }
  function rotateAround(px, py, rad) {
    ctx.translate(px, py); ctx.rotate(rad); ctx.translate(-px, -py);
  }

  // 瞳孔：在小畫布上移動後，只留眼眶（mask）裡面的部分
  let irisCv = null;
  function drawIris(p, im, ox, oy) {
    const mk = images[p.mask];
    if (!mk) { ctx.drawImage(im, ox, oy); return; }
    if (!irisCv) { irisCv = document.createElement("canvas"); irisCv.width = im.width; irisCv.height = im.height; }
    const g = irisCv.getContext("2d"), [gx, gy] = p.gaze || [3, 1.5], k = tune.gazeK || 1;
    const r = p.res || 1, dx = eyeLook.x * gx * k * r, dy = eyeLook.y * gy * k * r, sh = 1 - (p.shrink || 0) * act.yan;
    g.globalCompositeOperation = "copy";
    if (p.centers && sh < 0.995) {          // 瞳孔縮小：左右眼各自以中心縮放
      g.clearRect(0, 0, irisCv.width, irisCv.height); g.globalCompositeOperation = "source-over";
      const split = (p.centers[0][0] + p.centers[1][0]) / 2 * r;
      p.centers.map(([cx, cy]) => [cx * r, cy * r]).forEach(([cx, cy], i) => {
        g.save(); g.beginPath(); g.rect(i ? split : 0, 0, i ? irisCv.width - split : split, irisCv.height); g.clip();
        g.translate(cx + dx, cy + dy); g.scale(sh, sh); g.drawImage(im, -cx, -cy); g.restore();
      });
    } else g.drawImage(im, dx, dy);
    g.globalCompositeOperation = "destination-in";
    g.drawImage(mk, 0, 0);
    if (p.yan) { ctx.globalAlpha = Math.min(1, act.yan); ctx.drawImage(irisCv, ox, oy); ctx.globalAlpha = 1; }
    else ctx.drawImage(irisCv, ox, oy);
  }

  // 胸口呼吸：身體切橫條，腰以下不動，往上逐漸抬起，胸口那段稍微變寬
  function drawBody(im, chest, b, k = 1) {
    // k：圖片解析度倍數（2 倍圖時，外面已 scale(1/k)，這裡的座標都乘 k）
    const base = ctx.getTransform(), step = 6 * k, y1 = Math.min(im.height, (chest.waist + 40) * k);
    const cw = chest.waist * k, cyy = chest.y * k, cs = (chest.spread || 90) * k;
    const smooth = t => t * t * (3 - 2 * t);
    for (let y = 0; y < y1; y += step) {
      const yc = y + step / 2;
      const w = smooth(Math.max(0, Math.min(1, (cw - yc) / (cw - cyy))));
      const g = Math.exp(-(((yc - cyy) / cs) ** 2));
      ctx.setTransform(base);
      ctx.translate(0, -b * chest.lift * w * k);
      scaleAround(chest.cx * k, yc, 1 + b * (chest.swell || 0) * g, 1);
      ctx.drawImage(im, 0, y, im.width, step + 1, 0, y, im.width, step + 1);
    }
    ctx.setTransform(base);
    ctx.drawImage(im, 0, y1, im.width, im.height - y1, 0, y1, im.width, im.height - y1);
  }

  function applyCamera(ct) {
    ctx.setTransform(view.s, 0, 0, view.s, view.ox, view.oy);
    const [cw, ch] = rig.canvas;
    ctx.translate(Math.sin(ct) * (tune.camPx || 0), Math.sin(ct * 0.7 + 1) * (tune.camPx || 0) * 0.6);
    // 手持感：幾個不成倍數的頻率疊加 → 不規律的輕微晃動＋極小的旋轉
    if (tune.camShake && autoBox.checked) {
      const t = autoT, a = tune.camShake * params.motion;
      const sx = a * (0.6 * Math.sin(t * 1.13) + 0.3 * Math.sin(t * 2.71 + 1.3) + 0.1 * Math.sin(t * 5.9 + 0.4));
      const sy = a * (0.6 * Math.sin(t * 0.97 + 2.1) + 0.3 * Math.sin(t * 2.33 + 0.7) + 0.1 * Math.sin(t * 6.7 + 2));
      ctx.translate(sx, sy);
      rotateAround(cw / 2, ch / 2, (tune.camRollDeg || 0) * params.motion * Math.sin(t * 0.83 + 0.5) * Math.PI / 180);
    }
    // camBase：固定放大一點，讓漂移範圍永遠落在原圖內（不露出外擴的鏡像邊）
    ctx.translate(thunder * 1.5, thunder * 0.8);           // 遠雷微震
    const iz = 1 + 0.08 * (1 - sstep((performance.now() - introStart) / 3600));   // 開場慢慢拉開
    const z = iz * (tune.camBase || 1) * (1 + (tune.camZoom || 0) * (0.5 + 0.5 * Math.sin(ct * 0.5)));
    scaleAround(cw / 2, ch * 0.3, z, z);
  }

  // ---------- 魔法：魔法陣（程式畫，可旋轉、任意解析度）＋光帶粒子＋眼睛發光 ----------
  // 時間軸（秒）：0–1.2 閉眼聚氣 → 1.2 睜眼發光、魔法陣畫出來 → 2–7 光帶繞身、頭髮飄 → 7–9 淡出
  let magicT = -1, circleCv = null, ribbons = null;
  const MAGIC_LEN = 9;
  function magicLevel() {
    if (magicT < 0) return 0;
    const t = autoT - magicT;
    if (t > MAGIC_LEN) { magicT = -1; return 0; }
    const sm = x => { x = Math.max(0, Math.min(1, x)); return x * x * (3 - 2 * x); };
    return sm((t - 0.9) / 1.2) * (1 - sm((t - 7) / 2));
  }
  function startMagic() { touched(); addLove(8); if (magicT < 0) { magicT = autoT; ribbons = null; } }
  function magicCircle(R, color) {          // 預先畫成一張圖，每幀只旋轉貼上
    if (circleCv) return circleCv;
    const S = Math.ceil(R * 2.2), c = document.createElement("canvas"); c.width = c.height = S;
    const g = c.getContext("2d"); g.translate(S / 2, S / 2);
    g.strokeStyle = g.fillStyle = `rgb(${color})`; g.lineCap = "round";
    let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const ring = (r, w) => { g.lineWidth = w; g.beginPath(); g.arc(0, 0, r, 0, Math.PI * 2); g.stroke(); };
    ring(R, 4); ring(R * 0.93, 1.5); ring(R * 0.74, 3); ring(R * 0.68, 1.2); ring(R * 0.3, 2);
    // 外圈自創符文：每格隨機幾筆短線與弧
    const N = 40;
    for (let i = 0; i < N; i++) {
      g.save(); g.rotate(i / N * Math.PI * 2); g.translate(0, -R * 0.835); g.lineWidth = 2.2;
      for (let k = 0; k < 3; k++) {
        g.beginPath();
        if (rnd() < 0.35) g.arc((rnd() - 0.5) * 10, (rnd() - 0.5) * 12, 3 + rnd() * 4, rnd() * 6, rnd() * 6 + 3);
        else { g.moveTo((rnd() - 0.5) * 14, (rnd() - 0.5) * 16); g.lineTo((rnd() - 0.5) * 14, (rnd() - 0.5) * 16); }
        g.stroke();
      }
      g.restore();
    }
    // 七角星＋內圈小圓
    g.lineWidth = 2.5; g.beginPath();
    for (let i = 0; i <= 7; i++) { const a = -Math.PI / 2 + i * 3 * Math.PI * 2 / 7; g[i ? "lineTo" : "moveTo"](Math.cos(a) * R * 0.68, Math.sin(a) * R * 0.68); }
    g.stroke();
    for (let i = 0; i < 7; i++) { const a = -Math.PI / 2 + i * Math.PI * 2 / 7; g.beginPath(); g.arc(Math.cos(a) * R * 0.68, Math.sin(a) * R * 0.68, R * 0.05, 0, 7); g.stroke(); }
    for (let i = 0; i < 72; i++) { const a = i / 72 * Math.PI * 2, l = i % 6 ? 6 : 14; g.lineWidth = 1.5; g.beginPath(); g.moveTo(Math.cos(a) * R * 0.74, Math.sin(a) * R * 0.74); g.lineTo(Math.cos(a) * (R * 0.74 - l), Math.sin(a) * (R * 0.74 - l)); g.stroke(); }
    // 發光：模糊一份疊在底下
    const out = document.createElement("canvas"); out.width = out.height = S;
    const o = out.getContext("2d"); o.filter = "blur(6px)"; o.drawImage(c, 0, 0); o.filter = "none"; o.drawImage(c, 0, 0);
    return (circleCv = out);
  }
  let pinkCv = null;
  function pinkDot(color) {
    if (pinkCv) return pinkCv;
    pinkCv = document.createElement("canvas"); pinkCv.width = pinkCv.height = 32;
    const c = pinkCv.getContext("2d"), g = c.createRadialGradient(16, 16, 0, 16, 16, 16);
    g.addColorStop(0, "rgba(255,235,250,1)"); g.addColorStop(0.3, `rgba(${color},0.9)`); g.addColorStop(1, `rgba(${color},0)`);
    c.fillStyle = g; c.fillRect(0, 0, 32, 32); return pinkCv;
  }
  function drawMagicBack(vx, vy, ct, m) {    // 人物後面：魔法陣＋房間染色
    const M = rig.magic; if (!M || m <= 0) return;
    const t = autoT - magicT, [cx, cy] = M.center, R = M.radius;
    applyCamera(ct);
    ctx.translate(vx * tune.parallax * -0.3, vy * tune.parallax * -0.3 * 0.6);
    ctx.save(); ctx.globalCompositeOperation = "lighter";
    const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, R * 1.6);
    g.addColorStop(0, `rgba(${M.color},${0.4 * m})`); g.addColorStop(1, `rgba(${M.color},0)`);
    ctx.fillStyle = g; ctx.fillRect(cx - R * 1.6, cy - R * 1.6, R * 3.2, R * 3.2);
    const cv = magicCircle(R, M.color), grow = 0.85 + 0.15 * Math.min(1, m * 1.3);
    ctx.globalAlpha = Math.min(1, m * (1.1 + 0.2 * Math.sin(t * 5)));
    ctx.translate(cx, cy); ctx.scale(1, M.tilt || 1); ctx.rotate(t * 0.25);
    ctx.drawImage(cv, -cv.width / 2 * grow, -cv.height / 2 * grow, cv.width * grow, cv.height * grow);
    ctx.restore();
  }
  function drawMagicFront(vx, vy, ct, m, dt) {  // 人物前面：眼睛發光、光帶與粒子
    const M = rig.magic; if (!M || m <= 0) return;
    const t = autoT - magicT;
    applyCamera(ct);
    ctx.translate(vx * tune.parallax * 0.3, vy * tune.parallax * 0.3 * 0.6);
    ctx.save(); ctx.globalCompositeOperation = "lighter";
    for (const [ex, ey] of M.eyes || []) {
      const g = ctx.createRadialGradient(ex, ey, 0, ex, ey, 22);
      g.addColorStop(0, `rgba(255,170,220,${0.75 * m})`); g.addColorStop(0.35, `rgba(${M.color},${0.4 * m})`); g.addColorStop(1, `rgba(${M.color},0)`);
      ctx.fillStyle = g; ctx.fillRect(ex - 22, ey - 22, 44, 44);
    }
    // 光帶：粒子沿著繞身體的橢圓軌道跑，留下拖尾
    if (!ribbons) ribbons = Array.from({ length: 3 }, (_, i) => ({ ph: i * 2.1, sp: 1.1 + i * 0.25, yo: (i - 1) * 90, trail: [] }));
    const [bx, by] = M.orbit.center, [rx, ry] = M.orbit.radius, d = pinkDot(M.color);
    for (const rb of ribbons) {
      const a = rb.ph + t * rb.sp;
      const x = bx + Math.cos(a) * rx, y = by + rb.yo + Math.sin(a) * ry + Math.sin(a * 2.3) * 25;
      rb.trail.push([x, y, Math.sin(a)]); if (rb.trail.length > 80) rb.trail.shift();
      rb.trail.forEach(([px, py, z], i) => {
        if (z < -0.15) return;                // 繞到身體後面的那半圈不畫（被身體擋住）
        const k = i / rb.trail.length, r = 3 + k * 11;
        ctx.globalAlpha = m * k * 0.85;
        ctx.drawImage(d, px - r, py - r, r * 2, r * 2);
        if (i % 3 === 0) { const s = 1 + Math.random() * 2.5; ctx.drawImage(d, px + (Math.random() - 0.5) * 30 - s, py + (Math.random() - 0.5) * 30 - s, s * 2, s * 2); }
      });
    }
    ctx.globalAlpha = 1; ctx.restore();
  }

  // ---------- 房間動態：燈光閃爍、灰塵飄浮（rig.ambient，畫在背景之上、人物之下）----------
  let dust = null, dot = null;
  function dotSprite(color) {           // 預先畫好一顆柔邊光點，每幀只貼圖
    if (dot) return dot;
    dot = document.createElement("canvas"); dot.width = dot.height = 32;
    const c = dot.getContext("2d"), g = c.createRadialGradient(16, 16, 0, 16, 16, 16);
    g.addColorStop(0, `rgba(${color || "255,230,210"},1)`); g.addColorStop(1, "rgba(0,0,0,0)");
    c.fillStyle = g; c.fillRect(0, 0, 32, 32);
    return dot;
  }
  let heartCv = null;
  function heartSprite() {
    if (heartCv) return heartCv;
    heartCv = document.createElement("canvas"); heartCv.width = heartCv.height = 32;
    const c = heartCv.getContext("2d");
    c.shadowColor = "rgba(255,120,190,1)"; c.shadowBlur = 6; c.fillStyle = "rgba(255,170,215,1)";
    c.beginPath(); c.moveTo(16, 26); c.bezierCurveTo(4, 18, 5, 8, 11, 8); c.bezierCurveTo(14, 8, 16, 10, 16, 12);
    c.bezierCurveTo(16, 10, 18, 8, 21, 8); c.bezierCurveTo(27, 8, 28, 18, 16, 26); c.fill();
    return heartCv;
  }
  function drawAmbient(bgPart, vx, vy, ct, dt) {
    const amb = rig.ambient, k = params.ambient;
    if (!amb || k <= 0) return;
    const [cw, ch] = rig.canvas, [d0, d1] = bgPart.depthRamp || [0, 0];
    const depthAt = y => d0 + (d1 - d0) * Math.max(0, Math.min(1, y / ch));
    const t = autoT;
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    for (const [i, L] of (amb.lights || []).entries()) {
      const d = depthAt(L.y);
      applyCamera(ct);
      ctx.translate(vx * tune.parallax * d, vy * tune.parallax * d * 0.6);
      // 幾個不同頻率的正弦疊起來＝不規則的燭光閃動
      const f = 0.72 + 0.14 * Math.sin(t * 7.3 + i * 2) + 0.09 * Math.sin(t * 13.1 + i) + 0.05 * Math.sin(t * 23.7 + i * 5);
      const a = (L.amt || 0.35) * f * k * lightLevel;
      const g = ctx.createRadialGradient(L.x, L.y, 0, L.x, L.y, L.r);
      const c = L.color || "255,190,120";
      g.addColorStop(0, `rgba(${c},${a})`); g.addColorStop(0.4, `rgba(${c},${a * 0.35})`); g.addColorStop(1, `rgba(${c},0)`);
      ctx.fillStyle = g;
      ctx.fillRect(L.x - L.r, L.y - L.r, L.r * 2, L.r * 2);
    }
    const D = amb.dust;
    if (D) {
      const [x0, y0, x1, y1] = D.box || [0, 0, cw, ch];
      if (!dust) dust = Array.from({ length: D.count || 60 }, () => ({
        x: x0 + Math.random() * (x1 - x0), y: y0 + Math.random() * (y1 - y0),
        r: 1.5 + Math.random() * 3, ph: Math.random() * 6.28, sp: 4 + Math.random() * 10, z: Math.random() }));
      applyCamera(ct);
      const nd = perfLevel ? Math.ceil(dust.length / (perfLevel * 2)) : dust.length;
      for (let di = 0; di < nd; di++) { const q = dust[di];
        q.y -= q.sp * dt; q.x += Math.sin(t * 0.6 + q.ph) * 6 * dt;
        if (q.y < y0) { q.y = y1; q.x = x0 + Math.random() * (x1 - x0); }
        const d = -0.5 + q.z * 0.6;   // 灰塵在牆和人物之間
        const px = q.x + vx * tune.parallax * d, py = q.y + vy * tune.parallax * d * 0.6;
        ctx.globalAlpha = Math.max(0, (0.25 + 0.25 * Math.sin(t * 1.7 + q.ph)) * k * (D.alpha || 0.6));
        if (jirai) ctx.drawImage(heartSprite(), px - q.r * 2.2, py - q.r * 2.2, q.r * 4.4, q.r * 4.4);
        else ctx.drawImage(dotSprite(D.color), px - q.r * 2.5, py - q.r * 2.5, q.r * 5, q.r * 5);
      }
      ctx.globalAlpha = 1;
    }
    ctx.restore();
  }

  let last = performance.now(), fpsAcc = 0, fpsN = 0, drawMs = 0;
  const phys = { px: 0, v: 0, tilt: 0, tv: 0, a: 0, av: 0 };
  const sm = { headX: 0, headY: 0, headZ: 0 };
  const gaze = { x: 0, y: 0 }, eyeLook = { x: 0, y: 0 }, sacc = { x: 0, y: 0, next: 0 };
  let breathPh = 0, perfLevel = 0, perfAcc = 0, perfN = 0, perfSlow = 0;
  const fpsEl = document.getElementById("fps");

  function frame(now) {
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    fpsAcc += dt; fpsN++;
    // 效能保護：連續 3 秒平均低於 45 fps → 降一級（降解析度、少灰塵、背景少切幾條）
    perfAcc += dt; perfN++;
    if (perfAcc >= 1) {
      const f = perfN / perfAcc; perfAcc = 0; perfN = 0;
      perfSlow = f < 45 && !document.hidden ? perfSlow + 1 : 0;
      if (perfSlow >= 3 && perfLevel < 2) { perfLevel++; perfSlow = 0; resize(true); }
    }
    if (fpsAcc >= 0.5) {
      fpsEl.textContent = `${Math.round(fpsN / fpsAcc)} fps · 每幀 ${drawMs.toFixed(1)}ms${perfLevel ? ` · 省電 ${perfLevel}` : ""}`;
      fpsAcc = 0; fpsN = 0;
    }
    const t0 = performance.now();

    const auto = autoBox.checked;
    if (auto) autoT += dt;
    // 視差：滑鼠平滑追蹤；自動關閉時回正
    if (!drag && !gyroOn && releasedAt >= 0 && performance.now() / 1000 - releasedAt > 2.5) {
      const back = Math.exp(-dt * 0.9);       // 放開 2.5 秒後慢慢回正
      mouse.x *= back; mouse.y *= back;
      if (Math.abs(mouse.x) + Math.abs(mouse.y) < 0.002) { mouse.x = mouse.y = 0; releasedAt = -1; }
    }
    if (viewTarget) {                          // 抽屜開關時，畫面平滑縮放移動
      const e = 1 - Math.exp(-dt * 10);
      for (const key of ["s", "ox", "oy"]) view[key] += (viewTarget[key] - view[key]) * e;
    }
    const k = 1 - Math.exp(-dt * 6);
    mouse.sx += ((auto ? mouse.x : 0) - mouse.sx) * k;
    mouse.sy += ((auto ? mouse.y : 0) - mouse.sy) * k;

    updateAct(performance.now() / 1000, dt);
    const nowB = performance.now() / 1000;
    if (rig.weather?.lightning && autoBox.checked && nowB > nextBolt && magicT < 0) lightning();
    const bolt = boltLevel(nowB), sinceBolt = boltT >= 0 ? nowB - boltT : 9;
    thunder = sinceBolt > 0.7 && sinceBolt < 1.6 ? Math.sin((sinceBolt - 0.7) * 60) * (1.6 - sinceBolt) * 1.2 : 0;
    breathPh += dt * 2 * Math.PI / (tune.breathPeriod * act.breath);   // 打瞌睡時呼吸變慢變深
    const breathWave = Math.sin(breathPh) * params.breath * (0.85 + 0.15 * act.breath);
    const hairWave = autoT * 2 * Math.PI / tune.hairPeriod;
    const magic = magicLevel(), magicAge = magicT >= 0 ? autoT - magicT : -1;
    const eye = (magicAge >= 0 && magicAge < 1.1) ? 0 : params.eyeOpen * blinkFactor() * act.eye;   // 施法前先閉眼聚氣
    const mouth = params.mouthOpen;
    // 閒置時頭會自己輕微動（週期 7.3／5.1 秒，和呼吸 3.6、髮擺 2.8、鏡頭 10 秒錯開）
    const idle = auto ? (tune.idleHead || 0) : 0;
    // 拉桿值平滑跟隨（頭不會瞬移，頭髮物理也比較自然）
    const ks = 1 - Math.exp(-dt * 7);
    for (const key of ["headX", "headY", "headZ"]) sm[key] += (params[key] - sm[key]) * ks;
    const nowE = performance.now() / 1000;
    if (nowE > sacc.next) { sacc.x = (Math.random() - 0.5) * 0.5; sacc.y = (Math.random() - 0.5) * 0.4; sacc.next = nowE + 1.2 + Math.random() * 2.8; }
    const lock = act.yan, trem = lock > 0.3 ? (Math.random() - 0.5) * 0.12 : 0;
    const ex = Math.max(-1, Math.min(1, (mouse.sx * 1.1 + (sacc.x + act.hx * 1.4) * (1 - lock)) + trem));
    const ey = Math.max(-1, Math.min(1, mouse.sy * 0.8 + sacc.y + act.hy * 0.8));
    const ek = 1 - Math.exp(-dt * 22);                 // 眼睛動得快（跳視），頭動得慢
    eyeLook.x += (ex - eyeLook.x) * ek; eyeLook.y += (ey - eyeLook.y) * ek;
    const look = (tune.lookAtYou ?? 0.3) * (1 - Math.min(1, Math.abs(act.hx) * 2));   // 害羞／東張西望時不看你
    gaze.x += ((mouse.sx * look) - gaze.x) * (1 - Math.exp(-dt * 3));
    gaze.y += ((mouse.sy * look * 0.6) - gaze.y) * (1 - Math.exp(-dt * 3));
    const hx = Math.max(-1, Math.min(1, act.hx + gaze.x + sm.headX + idle * (Math.sin(autoT * 2 * Math.PI / 7.3) + 0.4 * Math.sin(autoT * 2 * Math.PI / 2.9 + 2))));
    const hy = Math.max(-1, Math.min(1, act.hy + gaze.y + sm.headY + idle * 0.6 * Math.sin(autoT * 2 * Math.PI / 5.1 + 1)));
    // 歪頭（Z 軸）：拉桿＋閒置時自己輕輕歪（6.1 秒），左右轉頭時也順勢歪一點
    const tiltDeg = (tune.tiltDeg || 0) * Math.max(-1.2, Math.min(1.2,
      act.tilt + sm.headZ + idle * 0.9 * Math.sin(autoT * 2 * Math.PI / 6.1 + 0.5) + (tune.tiltFromX || 0) * hx));
    // 頭髮物理：彈簧＋阻尼，被頭的加速度和歪頭甩動（頭停下時會甩過頭再晃回來）
    const headPx = hx * tune.headShift, dtS = Math.max(dt, 1e-3);
    const hv = (headPx - phys.px) / dtS, ha = (hv - phys.v) / dtS;
    const tv = (tiltDeg - phys.tilt) / dtS, ta = (tv - phys.tv) / dtS;
    phys.px = headPx; phys.v = hv; phys.tilt = tiltDeg; phys.tv = tv;
    if (tune.hairPhysics && dt > 0) {
      const K = tune.hairPhysics.k || 27, C = 2 * (tune.hairPhysics.damp || 0.22) * Math.sqrt(K);
      const drive = -(tune.hairPhysics.push || 0.22) * ha - (tune.hairPhysics.tiltPush || 0.9) * ta;
      if (kick) { phys.av += kick * 6; kick = 0; }   // 點擊／搖手機的瞬間衝量
      for (let n = 0; n < 2; n++) {           // 半步積分兩次，比較穩
        const h = dt / 2, acc = drive - K * phys.a - C * phys.av;
        phys.av += acc * h; phys.a += phys.av * h;
      }
      const mx = tune.hairPhysics.max || 4;
      phys.a = Math.max(-mx, Math.min(mx, phys.a));
    }
    // 燈光：朝目標值平滑變化；剛開燈時閃兩下
    const nowS = performance.now() / 1000, sinceSwitch = nowS - switchT;
    // 關燈：約 1.5 秒慢慢暗下；開燈：先不穩地閃兩下（0.8 秒），再約 1 秒慢慢亮到全亮
    let target = lightOn ? 1 : 0, rate = lightOn ? 2.2 : 2.0;
    if (lightOn && switchT >= 0 && sinceSwitch < 0.8) {
      const seq = [[0.14, 0.55], [0.36, 0.08], [0.5, 0.7], [0.8, 0.2]];
      target = seq.find(([end]) => sinceSwitch < end)[1];
      rate = 22;
    }
    if (lightOn && nowS > nextFlick) { flickT = nowS; nextFlick = nowS + 14 + Math.random() * 26; }
    if (lightOn && nowS - flickT < 0.35) { target *= (nowS - flickT) % 0.12 < 0.05 ? 0.45 : 0.85; rate = 30; }
    if (act.yan > 0.3 && lightOn) { target *= 0.75 + 0.25 * Math.random(); rate = 12; }   // 病嬌時燈不安定
    lightLevel += (target - lightLevel) * (1 - Math.exp(-dt * rate));
    if (window.RigSound) RigSound.mood(1 - lightLevel, act.yan);
    updateLove();
    const [hpx, hpy] = rig.headPivot;
    const [bpx, bpy] = rig.bodyPivot;
    // 鏡頭繞場景慢慢轉（camOrbit）：和滑鼠視差相加，近的東西移得多、遠的移得少
    const ct = autoT * 2 * Math.PI / (tune.camPeriod || 9);
    const amp = params.motion;
    const vx = (mouse.sx + (tune.camOrbit ? Math.sin(ct) * tune.camOrbit : 0)) * amp;
    const vy = (mouse.sy + (tune.camOrbit ? Math.sin(ct * 0.7 + 1) * tune.camOrbit * 0.5 : 0)) * amp;

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (backCv && !viewMoving()) ctx.drawImage(backCv, 0, 0);
    ctx.save();
    roundRectPath(ctx, view.ox, view.oy, rig.canvas[0] * view.s, rig.canvas[1] * view.s, 14 * (window.devicePixelRatio || 1));
    ctx.clip();

    for (const p of rig.parts) {
      const im = images[p.id];
      if (!im) continue;
      if (p.role === "eye_open"   && eye <  EYE_CLOSED_BELOW) continue;
      if (p.role === "eye_closed" && eye >= EYE_CLOSED_BELOW) continue;
      if (p.role === "mouth_open"   && mouth <= MOUTH_OPEN_ABOVE) continue;
      if (p.role === "mask") continue;
      let exprA = 1;
      if (p.role === "expr") {
        exprA = p.expr === "half" ? (eye >= EYE_CLOSED_BELOW && eye < 0.62 && act.happy < 0.3 && act.yawn < 0.3 ? 1 : 0)
              : p.expr === "happy" ? act.happy : p.expr === "yawn" ? act.yawn : 0;
        if (exprA < 0.02) continue;
      }
      if ((p.role === "eye_white" || p.role === "iris" || p.role === "yanpatch") && eye < EYE_CLOSED_BELOW) continue;
      if ((p.yan || p.role === "yanpatch") && act.yan < 0.02) continue;
      if (p.role === "mouth_smile" && (act.smile < 0.02 || mouth > MOUTH_OPEN_ABOVE)) continue;
      if (p.role === "mouth_closed" && mouth >  MOUTH_OPEN_ABOVE) continue;

      const depth = p.depth || 0;
      const pdepth = p.parallaxDepth ?? depth;   // 視差用的深度（可讓整個人物一起動）
      // 0) 整張畫面一起慢慢漂移＋推近（所有圖層同一變形，幅度再大也不會露邊）
      applyCamera(ct);
      // 背景依高度分層：depthRamp=[頂端深度, 底部深度]（牆遠、床近），切成橫條各自視差 → 房間有立體感
      if (p.depthRamp) {
        const [d0, d1] = p.depthRamp, ch = rig.canvas[1];
        const [ox, oy] = p.offset || [0, 0];
        const N = (p.strips || 64) >> (perfLevel || 0), sh = im.height / N, base = ctx.getTransform();
        for (let i = 0; i < N; i++) {
          const sy = i * sh, t = Math.max(0, Math.min(1, (oy + sy + sh / 2) / ch));
          const d = d0 + (d1 - d0) * t;
          ctx.setTransform(base);
          ctx.translate(vx * tune.parallax * d, vy * tune.parallax * d * 0.6);
          ctx.drawImage(im, 0, sy, im.width, sh + 1, ox, oy + sy, im.width, sh + 1);
        }
        drawAmbient(p, vx, vy, ct, dt);
        drawMagicBack(vx, vy, ct, magic);
        continue;
      }
      // 1) 視差（越前面移越多，背景反向）
      ctx.translate(vx * tune.parallax * pdepth, vy * tune.parallax * pdepth * 0.6);

      const chest = tune.chest;
      if (chest && (p.group === "body" || p.group === "head")) {
        // 2) 胸口呼吸：頭和手跟著胸口一起抬起；身體在 drawBody 裡只讓胸口那段鼓起
        if (p.group === "head") ctx.translate(0, -breathWave * chest.lift);
        else rotateAround(chest.cx, chest.waist, -tiltDeg * (tune.tiltBody || 0) * Math.PI / 180);   // 身體反方向一點點
      } else if (p.group === "body" || p.group === "head") {
        // 2) 呼吸：身體以腳底為軸輕微縮放，頭跟著胸口上下
        if (p.group === "body" || tune.breathTogether) {
          // breathTogether：頭和身體用同一個變形，彼此不錯開
          ctx.translate(0, -breathWave * tune.breathPx * 0.5);
          scaleAround(bpx, bpy, 1, 1 + breathWave * tune.breathScale);
        } else {
          ctx.translate(0, -breathWave * tune.breathPx);
        }
      }
      if (p.group === "head") {
        // 3) 轉頭：依深度位移（前髮最多、後髮反向）+ 輕微壓扁
        const shift = tune.headShift + tune.headDepthShift * depth;
        ctx.translate(hx * shift, hy * shift * 0.7);
        scaleAround(hpx, hpy, 1 - tune.headSquash * Math.abs(hx), 1 - tune.headSquash * 0.75 * Math.abs(hy));
        if (tiltDeg) rotateAround(hpx, hpy, tiltDeg * Math.PI / 180);
      }
      // 4) 部件自己的變形
      if (p.sway) {
        const [sx, sy] = p.sway.pivot;
        const float = magic * (p.sway.phys ?? 1) * (rig.magic?.hairFloat || 0) * (0.6 + 0.4 * Math.sin(autoT * 2.6 + (p.sway.phase || 0)));
        const deg = (Math.sin(hairWave + (p.sway.phase || 0)) * p.sway.deg * (tune.swayK || 1) + phys.a * (p.sway.phys ?? 1)) * params.hair + float;
        rotateAround(sx, sy, deg * Math.PI / 180);
      }
      if (p.role === "eye_open" && p.pivot && p.squash !== false) {
        const t = (eye - EYE_CLOSED_BELOW) / (1 - EYE_CLOSED_BELOW);
        scaleAround(p.pivot[0], p.pivot[1], 1, 0.35 + 0.65 * Math.max(0, Math.min(1, t)));
      }
      if (p.role === "mouth_open" && p.pivot) {
        const t = (mouth - MOUTH_OPEN_ABOVE) / (1 - MOUTH_OPEN_ABOVE);
        scaleAround(p.pivot[0], p.pivot[1], 1, 0.5 + 0.5 * t);
      }
      let [ox, oy] = p.offset || [0, 0];   // 例如背景四邊外擴：offset=[-24,-24]
      const res = p.res || 1;               // 2 倍解析度圖層：縮回原大小畫
      if (res !== 1) { ctx.save(); ctx.translate(ox, oy); ctx.scale(1 / res, 1 / res); ox = oy = 0; }
      if (chest && p.group === "body") drawBody(im, chest, breathWave, res);
      else if (p.role === "iris") drawIris(p, im, ox, oy);
      else if (p.role === "yanpatch") { ctx.globalAlpha = Math.min(1, act.yan); ctx.drawImage(im, ox, oy); ctx.globalAlpha = 1; }
      else if (p.role === "expr") { ctx.globalAlpha = Math.min(1, exprA); ctx.drawImage(im, ox, oy); ctx.globalAlpha = 1; }
      else if (p.role === "mouth_smile") { ctx.globalAlpha = Math.min(1, act.smile); ctx.drawImage(im, ox, oy); ctx.globalAlpha = 1; }
      else ctx.drawImage(im, ox, oy);
      if (res !== 1) ctx.restore();
      const Y = rig.yandere;
      if (Y && p.id === Y.after && act.yan > 0.02) {
        const [cx, cy, rx, ry] = Y.shadow;
        ctx.save(); ctx.beginPath(); ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2); ctx.clip();
        const g = ctx.createLinearGradient(0, cy - ry, 0, Y.shadowEnd);
        g.addColorStop(0, `rgba(25,8,35,${0.85 * act.yan})`); g.addColorStop(0.65, `rgba(40,10,50,${0.55 * act.yan})`); g.addColorStop(1, "rgba(40,10,50,0)");
        ctx.globalCompositeOperation = "multiply"; ctx.fillStyle = g; ctx.fillRect(cx - rx, cy - ry, rx * 2, Y.shadowEnd - cy + ry);
        ctx.restore();
      }
      if (p.role && p.role.startsWith("mouth") && act.blush > 0.01 && rig.react?.cheeks) {
        const r = rig.react.blushR || 26;
        for (const [cx, cy] of rig.react.cheeks) {
          const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
          g.addColorStop(0, `rgba(255,95,135,${0.3 * act.blush})`); g.addColorStop(1, "rgba(255,90,130,0)");
          ctx.fillStyle = g; ctx.beginPath(); ctx.ellipse(cx, cy, r, r * 0.6, 0, 0, Math.PI * 2); ctx.fill();
        }
      }
    }
    drawMagicFront(vx, vy, ct, magic, dt);
    if (lightLevel < 0.999) {
      // 夜色：乘法混色，把整張畫面壓暗並偏藍（月光）
      const n = (1 - lightLevel) * (1 - 0.45 * magic) * (1 - 0.8 * bolt), dk = rig.ambient?.dark || [70, 82, 130];
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalCompositeOperation = "multiply";
      ctx.fillStyle = `rgb(${dk.map(c => Math.round(255 + (c - 255) * n)).join(",")})`;
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.globalCompositeOperation = "source-over";
    }
    if (jirai || act.yan > 0.02) {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      const W = rig.canvas[0] * view.s, H = rig.canvas[1] * view.s;
      if (jirai) {                               // 地雷：粉黑色調（柔光粉＋壓一點紫）
        ctx.globalCompositeOperation = "soft-light"; ctx.fillStyle = "rgba(255,105,180,0.42)"; ctx.fillRect(view.ox, view.oy, W, H);
        ctx.globalCompositeOperation = "multiply"; ctx.fillStyle = "rgb(236,214,238)"; ctx.fillRect(view.ox, view.oy, W, H);
      }
      if (act.yan > 0.02) {                      // 病嬌：暗紅紫、四周壓暗
        ctx.globalCompositeOperation = "multiply";
        ctx.fillStyle = `rgba(150,60,110,${0.45 * act.yan})`; ctx.fillRect(view.ox, view.oy, W, H);
      }
      ctx.globalCompositeOperation = "source-over";
    }
    if (bolt > 0.01) {
      const W = rig.canvas[0] * view.s, H = rig.canvas[1] * view.s, L = rig.weather.lightning;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalCompositeOperation = "screen";
      const g = ctx.createLinearGradient(view.ox + W * (L.from?.[0] ?? 0), view.oy + H * (L.from?.[1] ?? 0), view.ox + W * 0.75, view.oy + H);
      const a = bolt * (L.amt ?? 0.55) * (1.25 - 0.5 * lightLevel);   // 關燈時更明顯
      g.addColorStop(0, `rgba(${L.color || "200,214,255"},${a})`); g.addColorStop(0.55, `rgba(${L.color || "200,214,255"},${a * 0.35})`); g.addColorStop(1, "rgba(0,0,0,0)");
      ctx.fillStyle = g; ctx.fillRect(view.ox, view.oy, W, H);
      ctx.globalCompositeOperation = "overlay";              // 冷色、高對比：亮的更亮、暗的留著
      ctx.fillStyle = `rgba(150,175,255,${bolt * 0.45})`; ctx.fillRect(view.ox, view.oy, W, H);
      ctx.globalCompositeOperation = "source-over";
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    if (vigCv) ctx.drawImage(vigCv, view.ox, view.oy, rig.canvas[0] * view.s, rig.canvas[1] * view.s);
    if (grainCv && !perfLevel && (rig.decor?.grain ?? 0.05) > 0) {
      ctx.globalCompositeOperation = "overlay"; ctx.globalAlpha = rig.decor?.grain ?? 0.05;
      const pat = ctx.createPattern(grainCv, "repeat");
      ctx.translate(Math.random() * 160, Math.random() * 160);
      ctx.fillStyle = pat; ctx.fillRect(-160, -160, canvas.width + 160, canvas.height + 160);
      ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalAlpha = 1; ctx.globalCompositeOperation = "source-over";
    }
    // 故障閃：地雷模式偶爾、病嬌開始時一次——把畫面切成幾條橫帶錯開，再疊一層錯位的紅藍
    const gnow = performance.now() / 1000;
    if ((jirai || act.yan > 0.5) && gnow > nextGlitch) { glitchT = gnow; nextGlitch = gnow + (act.yan > 0.5 ? 2.5 + Math.random() * 3 : 6 + Math.random() * 9); }
    if (gnow - glitchT < 0.18 && !perfLevel) {
      const W = rig.canvas[0] * view.s, H = rig.canvas[1] * view.s;
      for (let i = 0; i < 5; i++) {
        const y = view.oy + Math.random() * H, h = 4 + Math.random() * 26, d = (Math.random() - 0.5) * 30;
        ctx.drawImage(canvas, view.ox, y, W, h, view.ox + d, y, W, h);
      }
      ctx.globalCompositeOperation = "lighter"; ctx.globalAlpha = 0.18;
      ctx.drawImage(canvas, view.ox, view.oy, W, H, view.ox + 4, view.oy, W, H);
      ctx.globalAlpha = 1; ctx.globalCompositeOperation = "source-over";
    }
    const introT = (performance.now() - introStart) / 1000;
    if (introT < 1.6) {                                   // 開場：從黑暗中淡入
      ctx.fillStyle = `rgba(6,4,12,${1 - sstep(introT / 1.6)})`;
      ctx.fillRect(0, 0, canvas.width, canvas.height);
    }
    ctx.restore();
    drawMs += (performance.now() - t0 - drawMs) * 0.1;   // 繪製耗時（平滑），60fps 需 < 16ms
    requestAnimationFrame(frame);
  }

  load();
})();
