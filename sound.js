// 房間的聲音：全部用 Web Audio 即時合成（不用音檔）。雨聲、遠雷、音樂盒。
// 瀏覽器規定要使用者按一下才能出聲，所以由「聲音」按鈕呼叫 RigSound.start()。
(() => {
  let ac = null, master = null, rainGain = null, boxGain = null, on = false, boxTimer = 0;

  function noiseBuffer(sec, brown) {
    const n = ac.sampleRate * sec, b = ac.createBuffer(1, n, ac.sampleRate), d = b.getChannelData(0);
    let last = 0;
    for (let i = 0; i < n; i++) {
      const w = Math.random() * 2 - 1;
      if (brown) { last = (last + 0.02 * w) / 1.02; d[i] = last * 3.5; } else d[i] = w;
    }
    return b;
  }

  function buildRain() {
    // 底層：帶通濾過的白噪音＝遠處的雨；上層：隨機小水滴
    const src = ac.createBufferSource(); src.buffer = noiseBuffer(4, false); src.loop = true;
    const bp = ac.createBiquadFilter(); bp.type = "bandpass"; bp.frequency.value = 1100; bp.Q.value = 0.5;
    const lp = ac.createBiquadFilter(); lp.type = "lowpass"; lp.frequency.value = 3200;
    rainGain = ac.createGain(); rainGain.gain.value = 0.0;
    src.connect(bp).connect(lp).connect(rainGain).connect(master); src.start();
    const drip = () => {
      if (!on) return;
      const t = ac.currentTime, o = ac.createOscillator(), g = ac.createGain();
      o.frequency.setValueAtTime(1800 + Math.random() * 2400, t);
      o.frequency.exponentialRampToValueAtTime(400, t + 0.05);
      g.gain.setValueAtTime(0.012 + Math.random() * 0.02, t); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.06);
      o.connect(g).connect(rainGain); o.start(t); o.stop(t + 0.07);
      setTimeout(drip, 40 + Math.random() * 220);
    };
    drip();
  }

  // 音樂盒：自創的小旋律（五聲音階，慢慢循環），每個音是鐘聲音色（基音＋高泛音，指數衰減）
  const MELODY = [0, 4, 7, 9, 7, 4, 2, 4, 0, -3, 0, 2, 4, 2, 0, -1];
  const ROOT = 659.25;   // E5
  function bell(t, semi, vel) {
    const f = ROOT * Math.pow(2, semi / 12);
    for (const [mul, amp, dec] of [[1, 1, 1.6], [2.01, 0.35, 0.7], [3.98, 0.12, 0.35]]) {
      const o = ac.createOscillator(), g = ac.createGain();
      o.type = "sine"; o.frequency.value = f * mul * (1 + (Math.random() - 0.5) * 0.002);
      g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.06 * amp * vel, t + 0.005);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dec);
      o.connect(g).connect(boxGain); o.start(t); o.stop(t + dec + 0.05);
    }
  }
  function playBox() {
    if (!on) return;
    const t0 = ac.currentTime + 0.05, beat = 0.42;
    MELODY.forEach((s, i) => bell(t0 + i * beat * (1 + (Math.random() - 0.5) * 0.06), s, i % 4 === 0 ? 1 : 0.75));
    boxTimer = setTimeout(playBox, MELODY.length * beat * 1000 + 2600);
  }

  function thunder(delay = 0.7, power = 1) {
    if (!on) return;
    const t = ac.currentTime + delay, src = ac.createBufferSource();
    src.buffer = noiseBuffer(4, true);
    const lp = ac.createBiquadFilter(); lp.type = "lowpass"; lp.frequency.setValueAtTime(420, t); lp.frequency.exponentialRampToValueAtTime(90, t + 3);
    const g = ac.createGain();
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.9 * power, t + 0.08);
    g.gain.exponentialRampToValueAtTime(0.35 * power, t + 0.6); g.gain.exponentialRampToValueAtTime(0.0001, t + 3.6);
    src.connect(lp).connect(g).connect(master); src.start(t); src.stop(t + 4);
  }

  window.RigSound = {
    get on() { return on; },
    start() {
      if (!ac) {
        ac = new (window.AudioContext || window.webkitAudioContext)();
        master = ac.createGain(); master.gain.value = 0.8; master.connect(ac.destination);
        boxGain = ac.createGain(); boxGain.gain.value = 0.5; boxGain.connect(master);
        on = true; buildRain();
      }
      on = true; ac.resume();
      master.gain.setTargetAtTime(0.8, ac.currentTime, 0.4);
      clearTimeout(boxTimer); playBox();
    },
    stop() { on = false; clearTimeout(boxTimer); if (ac) master.gain.setTargetAtTime(0, ac.currentTime, 0.3); },
    thunder,
    // 每幀呼叫：night 0–1（關燈越暗雨越大），dark 0–1（病嬌時音樂盒變慢變小）
    mood(night, dark) {
      if (!ac || !on) return;
      rainGain.gain.setTargetAtTime(0.05 + 0.13 * night, ac.currentTime, 0.8);
      boxGain.gain.setTargetAtTime(0.5 * (1 - 0.8 * dark), ac.currentTime, 0.5);
    },
  };
})();
