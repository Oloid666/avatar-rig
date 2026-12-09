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

  let rig = null, tune = null, images = {};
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
    } catch (err) { setGyroMsg(`無法使用陀螺儀：${err.message}`); }
  });

  // 手機工具列：代按面板裡的按鈕；「調整」開關底部抽屜
  const panel = document.getElementById("panel");
  function syncTools() {
    for (const b of document.querySelectorAll("#tools [data-proxy]")) {
      const id = b.dataset.proxy;
      if (id === "light") { b.textContent = lightOn ? "關燈" : "開燈"; }
      if (id === "gyro") { b.textContent = gyroOn ? "陀螺儀 開" : "陀螺儀"; b.classList.toggle("on", gyroOn); }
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

  // 點一下：點到燈＝開關燈，點別的地方＝眨眼
  let lightOn = true, lightLevel = 1, switchT = -1, tapBlink = -1, down = null;
  const lightBtn = document.getElementById("light");
  function toggleLight() {
    lightOn = !lightOn; switchT = performance.now() / 1000;
    if (lightBtn) lightBtn.textContent = lightOn ? "關燈" : "開燈";
    syncTools();
  }
  if (lightBtn) lightBtn.addEventListener("click", toggleLight);
  syncTools();
  // 拖曳轉視角：手指（或按住滑鼠）左右滑＝轉房間；放開後停一下再慢慢回正
  let drag = null, releasedAt = -1;
  canvas.addEventListener("pointerdown", e => {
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
    if (hit) toggleLight(); else tapBlink = performance.now() / 1000;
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
    tune = { ...TUNING_DEFAULT, ...(rig.tuning || {}) };
    document.getElementById("charName").textContent = `角色：${rig.name || charName}`;
    const loaded = await Promise.all(rig.parts.map(p => loadImage(base + p.file)));
    rig.parts.forEach((p, i) => { images[p.id] = loaded[i]; });
    resize();
    requestAnimationFrame(frame);
  }

  // ---------- 畫布 ----------
  let view = { s: 1, ox: 0, oy: 0 }, viewTarget = null;
  function resize(snap = true) {
    const dpr = window.devicePixelRatio || 1;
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
  }
  function panelOpenMobile() {
    return panel.classList.contains("open") && window.matchMedia("(max-width: 700px)").matches;
  }
  window.addEventListener("resize", () => resize(true));

  // ---------- 動畫 ----------
  function blinkFactor() {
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

  // 胸口呼吸：身體切橫條，腰以下不動，往上逐漸抬起，胸口那段稍微變寬
  function drawBody(im, chest, b) {
    const base = ctx.getTransform(), step = 6, y1 = Math.min(im.height, chest.waist + 40);
    const smooth = t => t * t * (3 - 2 * t);
    for (let y = 0; y < y1; y += step) {
      const yc = y + step / 2;
      const w = smooth(Math.max(0, Math.min(1, (chest.waist - yc) / (chest.waist - chest.y))));
      const g = Math.exp(-(((yc - chest.y) / (chest.spread || 90)) ** 2));
      ctx.setTransform(base);
      ctx.translate(0, -b * chest.lift * w);
      scaleAround(chest.cx, yc, 1 + b * (chest.swell || 0) * g, 1);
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
    const z = (tune.camBase || 1) * (1 + (tune.camZoom || 0) * (0.5 + 0.5 * Math.sin(ct * 0.5)));
    scaleAround(cw / 2, ch * 0.3, z, z);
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
      for (const q of dust) {
        q.y -= q.sp * dt; q.x += Math.sin(t * 0.6 + q.ph) * 6 * dt;
        if (q.y < y0) { q.y = y1; q.x = x0 + Math.random() * (x1 - x0); }
        const d = -0.5 + q.z * 0.6;   // 灰塵在牆和人物之間
        const px = q.x + vx * tune.parallax * d, py = q.y + vy * tune.parallax * d * 0.6;
        ctx.globalAlpha = Math.max(0, (0.25 + 0.25 * Math.sin(t * 1.7 + q.ph)) * k * (D.alpha || 0.6));
        ctx.drawImage(dotSprite(D.color), px - q.r * 2.5, py - q.r * 2.5, q.r * 5, q.r * 5);
      }
      ctx.globalAlpha = 1;
    }
    ctx.restore();
  }

  let last = performance.now(), fpsAcc = 0, fpsN = 0, drawMs = 0;
  const phys = { px: 0, v: 0, tilt: 0, tv: 0, a: 0, av: 0 };
  const sm = { headX: 0, headY: 0, headZ: 0 };
  const fpsEl = document.getElementById("fps");

  function frame(now) {
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    fpsAcc += dt; fpsN++;
    if (fpsAcc >= 0.5) {
      fpsEl.textContent = `${Math.round(fpsN / fpsAcc)} fps · 每幀 ${drawMs.toFixed(1)}ms`;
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

    const breathWave = Math.sin(autoT * 2 * Math.PI / tune.breathPeriod) * params.breath;
    const hairWave = autoT * 2 * Math.PI / tune.hairPeriod;
    const eye = params.eyeOpen * blinkFactor();
    const mouth = params.mouthOpen;
    // 閒置時頭會自己輕微動（週期 7.3／5.1 秒，和呼吸 3.6、髮擺 2.8、鏡頭 10 秒錯開）
    const idle = auto ? (tune.idleHead || 0) : 0;
    // 拉桿值平滑跟隨（頭不會瞬移，頭髮物理也比較自然）
    const ks = 1 - Math.exp(-dt * 7);
    for (const key of ["headX", "headY", "headZ"]) sm[key] += (params[key] - sm[key]) * ks;
    const hx = Math.max(-1, Math.min(1, sm.headX + idle * (Math.sin(autoT * 2 * Math.PI / 7.3) + 0.4 * Math.sin(autoT * 2 * Math.PI / 2.9 + 2))));
    const hy = Math.max(-1, Math.min(1, sm.headY + idle * 0.6 * Math.sin(autoT * 2 * Math.PI / 5.1 + 1)));
    // 歪頭（Z 軸）：拉桿＋閒置時自己輕輕歪（6.1 秒），左右轉頭時也順勢歪一點
    const tiltDeg = (tune.tiltDeg || 0) * Math.max(-1.2, Math.min(1.2,
      sm.headZ + idle * 0.9 * Math.sin(autoT * 2 * Math.PI / 6.1 + 0.5) + (tune.tiltFromX || 0) * hx));
    // 頭髮物理：彈簧＋阻尼，被頭的加速度和歪頭甩動（頭停下時會甩過頭再晃回來）
    const headPx = hx * tune.headShift, dtS = Math.max(dt, 1e-3);
    const hv = (headPx - phys.px) / dtS, ha = (hv - phys.v) / dtS;
    const tv = (tiltDeg - phys.tilt) / dtS, ta = (tv - phys.tv) / dtS;
    phys.px = headPx; phys.v = hv; phys.tilt = tiltDeg; phys.tv = tv;
    if (tune.hairPhysics && dt > 0) {
      const K = tune.hairPhysics.k || 27, C = 2 * (tune.hairPhysics.damp || 0.22) * Math.sqrt(K);
      const drive = -(tune.hairPhysics.push || 0.22) * ha - (tune.hairPhysics.tiltPush || 0.9) * ta;
      for (let n = 0; n < 2; n++) {           // 半步積分兩次，比較穩
        const h = dt / 2, acc = drive - K * phys.a - C * phys.av;
        phys.av += acc * h; phys.a += phys.av * h;
      }
      phys.a = Math.max(-4, Math.min(4, phys.a));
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
    lightLevel += (target - lightLevel) * (1 - Math.exp(-dt * rate));
    const [hpx, hpy] = rig.headPivot;
    const [bpx, bpy] = rig.bodyPivot;
    // 鏡頭繞場景慢慢轉（camOrbit）：和滑鼠視差相加，近的東西移得多、遠的移得少
    const ct = autoT * 2 * Math.PI / (tune.camPeriod || 9);
    const amp = params.motion;
    const vx = (mouse.sx + (tune.camOrbit ? Math.sin(ct) * tune.camOrbit : 0)) * amp;
    const vy = (mouse.sy + (tune.camOrbit ? Math.sin(ct * 0.7 + 1) * tune.camOrbit * 0.5 : 0)) * amp;

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.save();
    ctx.beginPath();
    ctx.rect(view.ox, view.oy, rig.canvas[0] * view.s, rig.canvas[1] * view.s);
    ctx.clip();

    for (const p of rig.parts) {
      const im = images[p.id];
      if (!im) continue;
      if (p.role === "eye_open"   && eye <  EYE_CLOSED_BELOW) continue;
      if (p.role === "eye_closed" && eye >= EYE_CLOSED_BELOW) continue;
      if (p.role === "mouth_open"   && mouth <= MOUTH_OPEN_ABOVE) continue;
      if (p.role === "mouth_closed" && mouth >  MOUTH_OPEN_ABOVE) continue;

      const depth = p.depth || 0;
      const pdepth = p.parallaxDepth ?? depth;   // 視差用的深度（可讓整個人物一起動）
      // 0) 整張畫面一起慢慢漂移＋推近（所有圖層同一變形，幅度再大也不會露邊）
      applyCamera(ct);
      // 背景依高度分層：depthRamp=[頂端深度, 底部深度]（牆遠、床近），切成橫條各自視差 → 房間有立體感
      if (p.depthRamp) {
        const [d0, d1] = p.depthRamp, ch = rig.canvas[1];
        const [ox, oy] = p.offset || [0, 0];
        const N = p.strips || 64, sh = im.height / N, base = ctx.getTransform();
        for (let i = 0; i < N; i++) {
          const sy = i * sh, t = Math.max(0, Math.min(1, (oy + sy + sh / 2) / ch));
          const d = d0 + (d1 - d0) * t;
          ctx.setTransform(base);
          ctx.translate(vx * tune.parallax * d, vy * tune.parallax * d * 0.6);
          ctx.drawImage(im, 0, sy, im.width, sh + 1, ox, oy + sy, im.width, sh + 1);
        }
        drawAmbient(p, vx, vy, ct, dt);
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
        const deg = (Math.sin(hairWave + (p.sway.phase || 0)) * p.sway.deg + phys.a * (p.sway.phys ?? 1)) * params.hair;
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
      const [ox, oy] = p.offset || [0, 0];   // 例如背景四邊外擴：offset=[-24,-24]
      if (chest && p.group === "body") drawBody(im, chest, breathWave);
      else ctx.drawImage(im, ox, oy);
    }
    if (lightLevel < 0.999) {
      // 夜色：乘法混色，把整張畫面壓暗並偏藍（月光）
      const n = 1 - lightLevel, dk = rig.ambient?.dark || [70, 82, 130];
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalCompositeOperation = "multiply";
      ctx.fillStyle = `rgb(${dk.map(c => Math.round(255 + (c - 255) * n)).join(",")})`;
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.globalCompositeOperation = "source-over";
    }
    ctx.restore();
    drawMs += (performance.now() - t0 - drawMs) * 0.1;   // 繪製耗時（平滑），60fps 需 < 16ms
    requestAnimationFrame(frame);
  }

  load();
})();
