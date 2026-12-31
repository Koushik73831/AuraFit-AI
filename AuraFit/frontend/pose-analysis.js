/* AuraFit photo scan.
   MediaPipe Pose Landmarker (runs in the browser) -> posture differences -> tailored movement plan.
   Photos never leave the device. Results are 2-D photo observations, not medical measurements. */
(() => {
  'use strict';

  const MP_VERSION = '0.10.21';
  const LOCAL_BASE = '/vendor/mediapipe';
  const MODEL_LOCAL = `${LOCAL_BASE}/pose_landmarker_lite.task`;
  const MODEL_REMOTE = 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task';
  const MAX_SIDE = 960;           // photos are downscaled before scanning (avoids GPU/memory limits on 10 MB photos)
  const MIN_VISIBILITY = 0.6;

  const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const $ = id => document.getElementById(id);
  const deg = r => r * 180 / Math.PI;

  class ScanError extends Error {
    constructor(title, message, tips = []) { super(message); this.title = title; this.tips = tips; }
  }

  /* ---------------------------------------------------------------- MediaPipe loading */
  let landmarkerPromise = null;

  async function importMediaPipe() {
    const sources = [
      {module: `${LOCAL_BASE}/vision_bundle.mjs`, wasm: `${LOCAL_BASE}/wasm`},
      {module: `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${MP_VERSION}/+esm`,
       wasm: `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${MP_VERSION}/wasm`},
      {module: `https://unpkg.com/@mediapipe/tasks-vision@${MP_VERSION}/vision_bundle.mjs`,
       wasm: `https://unpkg.com/@mediapipe/tasks-vision@${MP_VERSION}/wasm`}
    ];
    for (const source of sources) {
      try {
        const mp = await import(source.module);
        if (mp && mp.PoseLandmarker && mp.FilesetResolver) return {mp, wasm: source.wasm};
      } catch (error) {
        console.warn('MediaPipe source unavailable:', source.module, error);
      }
    }
    throw new ScanError('The scanner could not start',
      'The pose-scanning library did not load.',
      ['Make sure you opened the site at http://127.0.0.1:8000 (not by double-clicking index.html).',
       'Check that the folder frontend/vendor/mediapipe exists, then refresh with Ctrl+F5.']);
  }

  async function pickModelPath() {
    try {
      const head = await fetch(MODEL_LOCAL, {method: 'HEAD'});
      if (head.ok) return MODEL_LOCAL;
    } catch (_) { /* fall through to the online copy */ }
    return MODEL_REMOTE;
  }

  function getLandmarker() {
    if (!landmarkerPromise) {
      landmarkerPromise = (async () => {
        const {mp, wasm} = await importMediaPipe();
        const fileset = await mp.FilesetResolver.forVisionTasks(wasm);
        const modelAssetPath = await pickModelPath();
        try {
          // CPU is used on purpose: it is fast enough for single photos and works on every browser/GPU.
          return await mp.PoseLandmarker.createFromOptions(fileset, {
            baseOptions: {modelAssetPath, delegate: 'CPU'}, runningMode: 'IMAGE', numPoses: 1
          });
        } catch (error) {
          console.warn('Pose model could not be created:', error);
          throw new ScanError('The pose model could not be loaded',
            modelAssetPath === MODEL_LOCAL
              ? 'The local pose model file looks damaged.'
              : 'The pose model file is not in the project and could not be downloaded from Google storage.',
            ['Run  python download_pose_model.py  once from the project folder (needs access to storage.googleapis.com).',
             'Then restart the server and refresh the page with Ctrl+F5.']);
        }
      })().catch(error => { landmarkerPromise = null; throw error; });
    }
    return landmarkerPromise;
  }

  /* ---------------------------------------------------------------- photo -> canvas -> landmarks */
  async function imageToCanvas(img, which) {
    if (!img || !img.getAttribute('src')) {
      throw new ScanError('Photo missing', `Please add your ${which} photo first.`);
    }
    try { await img.decode(); } catch (_) { /* decode() can reject for already-decoded images */ }
    if (!img.naturalWidth || !img.naturalHeight) {
      throw new ScanError('A photo could not be read', `The ${which} photo could not be opened.`,
        ['Choose the photo again (JPG, PNG or WebP, up to 10 MB).']);
    }
    const scale = Math.min(1, MAX_SIDE / Math.max(img.naturalWidth, img.naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
    canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas;
  }

  function detectOnCanvas(landmarker, canvas) {
    try {
      const result = landmarker.detect(canvas);
      return result && result.landmarks && result.landmarks[0] ? result.landmarks[0] : null;
    } catch (error) {
      console.warn('Pose detection failed:', error);
      throw new ScanError('The photo could not be scanned', 'This photo could not be processed by the pose scanner.',
        ['Try a different photo, or save it again as a JPG and retry.']);
    }
  }

  /* ---------------------------------------------------------------- measurements */
  const L = {NOSE: 0, EAR_L: 7, EAR_R: 8, SH_L: 11, SH_R: 12, HIP_L: 23, HIP_R: 24, ANK_L: 27, ANK_R: 28};

  /* Landmarks are converted to real pixels first. Normalised x/y use different scales on non-square photos,
     which would distort every angle and ratio. */
  function analyzePose(landmarks, width, height) {
    const P = landmarks.map(p => ({
      x: p.x * width, y: p.y * height, v: p.visibility ?? 1,
      inFrame: p.x >= 0 && p.x <= 1 && p.y >= 0 && p.y <= 1
    }));
    const ok = i => !!P[i] && P[i].v >= MIN_VISIBILITY && P[i].inFrame;
    const avail = {
      head: ok(L.NOSE), ears: ok(L.EAR_L) && ok(L.EAR_R),
      shoulders: ok(L.SH_L) && ok(L.SH_R),
      hips: ok(L.HIP_L) && ok(L.HIP_R),
      legs: ok(L.ANK_L) && ok(L.ANK_R)
    };
    const d = (a, b) => Math.hypot(P[a].x - P[b].x, P[a].y - P[b].y);
    const mid = (a, b) => ({x: (P[a].x + P[b].x) / 2, y: (P[a].y + P[b].y) / 2});
    // Positive = the photo's left side sits higher. Order by x so photo-left/right is unambiguous.
    const level = (a, b) => {
      const [l, r] = P[a].x <= P[b].x ? [P[a], P[b]] : [P[b], P[a]];
      return deg(Math.atan2(r.y - l.y, r.x - l.x));
    };
    const m = {avail, width, height, P, ok};
    if (avail.shoulders) {
      const sm = mid(L.SH_L, L.SH_R), sw = d(L.SH_L, L.SH_R);
      m.sm = sm; m.shoulderWidth = sw; m.shoulderTilt = level(L.SH_L, L.SH_R);
      if (avail.head) m.headShift = (P[L.NOSE].x - sm.x) / Math.max(sw, 1) * 100;
      if (avail.ears) m.headTilt = level(L.EAR_L, L.EAR_R);
      if (avail.hips) {
        const hm = mid(L.HIP_L, L.HIP_R), hw = d(L.HIP_L, L.HIP_R);
        m.hm = hm; m.hipWidth = hw; m.hipTilt = level(L.HIP_L, L.HIP_R);
        m.trunkLean = deg(Math.atan2(sm.x - hm.x, Math.max(hm.y - sm.y, 1)));   // + = shoulders shifted toward photo-right
        m.shoulderToHip = sw / Math.max(hw, 1);
        if (avail.legs) {
          const am = mid(L.ANK_L, L.ANK_R);
          m.balance = (hm.x - am.x) / Math.max(hw, 1) * 100;
          if (avail.head) {
            const bodyH = Math.max(am.y - P[L.NOSE].y, 1);
            m.shoulderToHeight = sw / bodyH * 100;
            m.torsoToHeight = Math.hypot(sm.x - hm.x, sm.y - hm.y) / bodyH * 100;
          }
        }
      }
    }
    return m;
  }

  /* Row definitions. group "posture": compare size of the deviation. group "shape": compare the ratio itself. */
  const side = (v, pos, neg, eps) => Math.abs(v) < eps ? 'about level' : (v > 0 ? pos : neg);
  const ROWS = [
    {id: 'shoulderTilt', group: 'posture', label: 'Shoulder level', unit: '°', tol: 1.5, needs: ['shoulders'],
     text: v => side(v, 'left side of photo higher', 'right side of photo higher', 0.5), more: 'shoulder tilt'},
    {id: 'hipTilt', group: 'posture', label: 'Hip level', unit: '°', tol: 1.5, needs: ['shoulders', 'hips'],
     text: v => side(v, 'left side of photo higher', 'right side of photo higher', 0.5), more: 'hip tilt'},
    {id: 'trunkLean', group: 'posture', label: 'Upper-body lean', unit: '°', tol: 2, needs: ['shoulders', 'hips'],
     text: v => side(v, 'leaning toward right of photo', 'leaning toward left of photo', 0.7), more: 'lean'},
    {id: 'headShift', group: 'posture', label: 'Head position', unit: '%', tol: 6, needs: ['shoulders', 'head'],
     text: v => side(v, 'shifted toward right of photo', 'shifted toward left of photo', 3), more: 'sideways head shift'},
    {id: 'headTilt', group: 'posture', label: 'Head tilt', unit: '°', tol: 2, needs: ['shoulders', 'ears'],
     text: v => side(v, 'left side of photo higher', 'right side of photo higher', 0.7), more: 'head tilt'},
    {id: 'balance', group: 'posture', label: 'Weight over feet', unit: '%', tol: 8, needs: ['shoulders', 'hips', 'legs'],
     text: v => side(v, 'hips toward right of feet', 'hips toward left of feet', 3), more: 'sideways weight shift'},
    {id: 'shoulderToHip', group: 'shape', label: 'Shoulder width vs hip width', unit: '×', dp: 2, tol: 0.06, needs: ['shoulders', 'hips'],
     hi: 'shoulders that look wider compared with the hips', lo: 'hips that look wider compared with the shoulders'},
    {id: 'shoulderToHeight', group: 'shape', label: 'Shoulder width vs height', unit: '%', dp: 1, tol: 1.2, needs: ['shoulders', 'hips', 'legs', 'head'],
     hi: 'wider shoulders for the same height', lo: 'narrower shoulders for the same height'},
    {id: 'torsoToHeight', group: 'shape', label: 'Upper-body length vs height', unit: '%', dp: 1, tol: 1.5, needs: ['shoulders', 'hips', 'legs', 'head'],
     hi: 'a longer upper body for the same height', lo: 'a shorter upper body for the same height'}
  ];

  function compare(a, b) {
    return ROWS.map(r => {
      const has = m => r.needs.every(n => m.avail[n]) && Number.isFinite(m[r.id]);
      const av = has(a) ? a[r.id] : null, bv = has(b) ? b[r.id] : null;
      const row = {...r, you: av, target: bv, diff: null, status: 'skipped', note: ''};
      if (av === null || bv === null) {
        row.note = av === null && bv === null ? 'Not clearly visible in either photo'
          : (av === null ? 'Not clearly visible in your photo' : 'Not clearly visible in the target photo');
        return row;
      }
      if (r.group === 'posture') {
        row.diff = Math.abs(av) - Math.abs(bv);                         // + = your photo shows more of it
        if (Math.abs(row.diff) <= r.tol) { row.status = 'same'; row.note = `About the same ${r.more} as the target photo.`; }
        else if (row.diff > 0) { row.status = 'more'; row.note = `Your photo shows more ${r.more} than the target photo.`; }
        else { row.status = 'less'; row.note = `Your photo shows less ${r.more} than the target photo.`; }
      } else {
        row.diff = bv - av;                                             // + = target is higher
        if (Math.abs(row.diff) <= r.tol) { row.status = 'same'; row.note = 'Very similar proportions.'; }
        else if (row.diff > 0) { row.status = 'target-higher'; row.note = `The target photo shows ${r.hi}.`; }
        else { row.status = 'target-lower'; row.note = `The target photo shows ${r.lo}.`; }
      }
      return row;
    });
  }

  /* ---------------------------------------------------------------- movement plan */
  const MOVES = {
    circles: {name: 'Easy shoulder circles', area: 'Warm-up',
      steps: ['Stand tall with arms relaxed.', 'Roll both shoulders up, back and down in slow circles.', 'Switch direction halfway.'],
      dose: '2 rounds · 8 slow circles each way', tip: 'Keep your neck soft. Make the circles smaller if anything pinches.'},
    sideReach: {name: 'Standing side reach', area: 'Shoulders & sides',
      steps: ['Stand with feet hip-width apart.', 'Raise one arm overhead and lean gently to the opposite side.', 'Breathe out, hold, then switch sides.'],
      dose: '2 rounds · 20 seconds each side', tip: 'Reach only as far as feels comfortable. Spend an extra breath on the tighter-feeling side.'},
    bladeSqueeze: {name: 'Shoulder blade squeezes', area: 'Upper back',
      steps: ['Sit or stand tall with arms by your sides, palms forward.', 'Gently draw your shoulder blades toward each other and slightly down.', 'Hold for a moment, then relax.'],
      dose: '2 rounds · 10 squeezes, 3-second hold', tip: 'Think “open the chest”, not “pull the shoulders up to the ears”.'},
    chinTuck: {name: 'Chin tucks', area: 'Neck & head position',
      steps: ['Stand with your back against a wall, eyes forward.', 'Slide your chin gently straight back, as if making a soft double chin.', 'Hold, then relax.'],
      dose: '2 rounds · 8 tucks, 5-second hold', tip: 'The movement is small. Do not tip your head up or down.'},
    neckSide: {name: 'Gentle neck side stretch', area: 'Neck',
      steps: ['Sit tall with shoulders relaxed.', 'Slowly bring one ear toward the same-side shoulder until you feel a mild stretch.', 'Breathe, return to centre, then switch sides.'],
      dose: '2 rounds · 20 seconds each side', tip: 'No pulling with your hand. Stop if you feel tingling or pain.'},
    wallPushup: {name: 'Wall push-ups', area: 'Chest, arms & shoulders',
      steps: ['Stand an arm’s length from a wall, hands at shoulder height.', 'Bend your elbows to bring your chest toward the wall.', 'Press back to the start.'],
      dose: '2 rounds · 8–10 reps', tip: 'Keep your body in one straight line and move slowly.'},
    lateralRaise: {name: 'Side raises with water bottles', area: 'Shoulders',
      steps: ['Hold a light water bottle in each hand at your sides.', 'Lift your arms out to the sides to shoulder height, elbows soft.', 'Lower slowly.'],
      dose: '2 rounds · 10 reps', tip: 'Light is enough. Keep shoulders away from your ears.'},
    bridge: {name: 'Glute bridges', area: 'Hips & lower back',
      steps: ['Lie on your back, knees bent, feet flat on the floor.', 'Press through your feet and lift your hips until your body makes a straight line.', 'Lower slowly.'],
      dose: '2 rounds · 10 reps', tip: 'Squeeze your hips, not your lower back. Keep both hips level.'},
    singleLeg: {name: 'Supported single-leg stand', area: 'Balance & hips',
      steps: ['Stand next to a wall or chair and rest your fingertips on it.', 'Lift one foot slightly off the floor and keep your hips level.', 'Switch legs.'],
      dose: '2 rounds · 20 seconds each leg', tip: 'Keep the support light. Stand tall rather than leaning on it.'},
    deadBug: {name: 'Dead bug', area: 'Core',
      steps: ['Lie on your back with knees bent over your hips and arms up.', 'Slowly lower one arm and the opposite foot toward the floor.', 'Return and switch sides.'],
      dose: '2 rounds · 6 per side', tip: 'Keep your lower back resting comfortably on the floor.'},
    birdDog: {name: 'Bird dog', area: 'Core & back',
      steps: ['Start on hands and knees, back flat.', 'Reach one arm forward and the opposite leg back.', 'Hold briefly, return, switch sides.'],
      dose: '2 rounds · 6 per side', tip: 'Move slowly and keep your hips square to the floor.'},
    sitStand: {name: 'Chair sit-to-stands', area: 'Legs & hips',
      steps: ['Sit near the front of a sturdy chair, feet flat.', 'Lean slightly forward and stand up.', 'Sit back down slowly.'],
      dose: '2 rounds · 8 reps', tip: 'Use your hands for support if needed.'},
    lunge: {name: 'Supported reverse lunges', area: 'Legs & hips',
      steps: ['Hold a chair or wall for balance.', 'Step one foot back and bend both knees gently.', 'Push through the front foot to return, then switch.'],
      dose: '2 rounds · 6 per leg', tip: 'Take a short step. Keep your front knee over your ankle.'},
    reset: {name: 'Stand-tall reset', area: 'Cool-down',
      steps: ['Stand with feet hip-width apart, weight even on both feet.', 'Imagine a string lifting the crown of your head and let your shoulders relax down.', 'Take slow breaths in and out.'],
      dose: '1 round · 5 slow breaths', tip: 'Try it in front of a mirror or beside a door frame.'}
  };

  function pickMoves(you, target) {
    const picks = new Map();      // key -> {score, reason, group}
    const add = (key, score, reason, group = 'posture', topic = key) => { if (!picks.has(key) || picks.get(key).score < score) picks.set(key, {score, reason, group, topic}); };
    const n = (v, d = 1) => Math.abs(v).toFixed(d);

    if (you.avail.shoulders && Math.abs(you.shoulderTilt) >= 2) {
      const why = `Your shoulder line is tilted about ${n(you.shoulderTilt)}° in the photo.`;
      add('sideReach', Math.abs(you.shoulderTilt), why, 'posture', 'shoulder'); add('bladeSqueeze', Math.abs(you.shoulderTilt) - 0.1, why, 'posture', 'shoulder');
    }
    if (Number.isFinite(you.hipTilt) && Math.abs(you.hipTilt) >= 2) {
      const why = `Your hip line is tilted about ${n(you.hipTilt)}° in the photo.`;
      add('bridge', Math.abs(you.hipTilt), why, 'posture', 'hip'); add('singleLeg', Math.abs(you.hipTilt) - 0.1, why, 'posture', 'hip');
    }
    if (Number.isFinite(you.trunkLean) && Math.abs(you.trunkLean) >= 3) {
      const why = `Your upper body leans about ${n(you.trunkLean)}° from vertical in the photo.`;
      add('deadBug', Math.abs(you.trunkLean), why, 'posture', 'lean'); add('birdDog', Math.abs(you.trunkLean) - 0.1, why, 'posture', 'lean');
    }
    if (Number.isFinite(you.headShift) && Math.abs(you.headShift) >= 8 || Number.isFinite(you.headTilt) && Math.abs(you.headTilt) >= 3) {
      const why = 'Your head sits slightly off-centre or tilted over your shoulders in the photo.';
      add('chinTuck', 6, why, 'posture', 'head'); add('neckSide', 5.5, why, 'posture', 'head');
    }
    if (Number.isFinite(you.balance) && Math.abs(you.balance) >= 10) {
      add('singleLeg', Math.abs(you.balance) / 2, 'Your weight sits a little to one side over your feet in the photo.', 'posture', 'balance');
    }
    if (Number.isFinite(you.shoulderToHip) && Number.isFinite(target.shoulderToHip)) {
      const d = target.shoulderToHip - you.shoulderToHip;
      if (d >= 0.08) {
        const why = 'Your target photo shows shoulders that are wider compared with the hips, so upper-body strength is a good focus.';
        add('wallPushup', 5 + d, why, 'shape'); add('lateralRaise', 4.9 + d, why, 'shape');
      } else if (d <= -0.08) {
        const why = 'Your target photo shows more lower-body emphasis, so leg and hip strength is a good focus.';
        add('sitStand', 5 - d, why, 'shape'); add('lunge', 4.9 - d, why, 'shape');
      }
    }
    // Make sure there are always at least 3 meaningful moves, even for very similar or partial photos.
    add('wallPushup', 1, 'A simple, steady strength move for chest, arms and shoulders.', 'base');
    add('sitStand', 0.9, 'Builds everyday strength in your legs and hips.', 'base');
    add('bridge', 0.8, 'A gentle way to wake up your hips and lower back.', 'base');

    // Mix: up to 2 moves for posture findings, up to 2 for the target photo's proportions, then fill by score.
    const ranked = [...picks.entries()].sort((x, y) => y[1].score - x[1].score);
    const chosen = [];
    const take = (group, count) => ranked.filter(([k, v]) => v.group === group && !chosen.some(c => c[0] === k)).slice(0, count).forEach(e => chosen.push(e));
    const topics = new Set();
    ranked.filter(([, v]) => v.group === 'posture').forEach(e => {      // best move per finding, two different findings
      if (chosen.length < 2 && !topics.has(e[1].topic)) { topics.add(e[1].topic); chosen.push(e); }
    });
    take('posture', Math.max(0, 2 - chosen.length)); take('shape', 2);
    ranked.filter(([k]) => !chosen.some(c => c[0] === k)).slice(0, Math.max(0, 4 - chosen.length)).forEach(e => chosen.push(e));
    const middle = chosen.map(([key, v]) => ({...MOVES[key], reason: v.reason}));
    return [
      {...MOVES.circles, reason: 'Warm up your shoulders and upper back before the main moves.'},
      ...middle,
      {...MOVES.reset, reason: 'Finish by letting your body settle into an easy, tall stance.'}
    ];
  }

  /* ---------------------------------------------------------------- annotated photo */
  const BONES = [[11, 12], [11, 13], [13, 15], [12, 14], [14, 16], [11, 23], [12, 24], [23, 24], [23, 25], [25, 27], [24, 26], [26, 28]];

  function drawAnnotated(canvasEl, sourceCanvas, m) {
    canvasEl.width = sourceCanvas.width; canvasEl.height = sourceCanvas.height;
    const ctx = canvasEl.getContext('2d');
    ctx.drawImage(sourceCanvas, 0, 0);
    const lw = Math.max(2, canvasEl.width / 220);
    ctx.lineCap = 'round';
    const line = (a, b, color, w = lw) => {
      ctx.strokeStyle = color; ctx.lineWidth = w; ctx.beginPath();
      ctx.moveTo(m.P[a].x, m.P[a].y); ctx.lineTo(m.P[b].x, m.P[b].y); ctx.stroke();
    };
    ctx.globalAlpha = 0.9;
    BONES.forEach(([a, b]) => { if (m.ok(a) && m.ok(b)) line(a, b, 'rgba(255,255,255,0.85)', lw * 0.8); });
    if (m.avail.shoulders) line(L.SH_L, L.SH_R, '#22d3ee', lw * 1.6);
    if (m.avail.hips) line(L.HIP_L, L.HIP_R, '#a78bfa', lw * 1.6);
    ctx.fillStyle = '#10b981';
    [0, 11, 12, 13, 14, 15, 16, 23, 24, 25, 26, 27, 28].forEach(i => {
      if (!m.ok(i)) return;
      ctx.beginPath(); ctx.arc(m.P[i].x, m.P[i].y, lw * 1.5, 0, Math.PI * 2); ctx.fill();
    });
    ctx.globalAlpha = 1;
  }

  /* ---------------------------------------------------------------- rendering */
  const fmt = (v, r) => `${Math.abs(v).toFixed(r.dp ?? 1)}${r.unit}`;
  const fmtSigned = (v, r) => {
    const text = Math.abs(v).toFixed(r.dp ?? 1);
    const zero = Number(text) === 0;
    return `${zero ? '' : (v > 0 ? '+' : '−')}${text}${r.unit}`;
  };

  function notice(root, title, message, tips = []) {
    root.classList.remove('hidden');
    root.innerHTML = `<div class="scan-notice" role="status"><strong>${esc(title)}</strong><p>${esc(message)}</p>` +
      (tips.length ? `<ul>${tips.map(t => `<li>${esc(t)}</li>`).join('')}</ul>` : '') + '</div>';
    root.scrollIntoView({behavior: 'smooth', block: 'nearest'});
  }

  function summarize(rows) {
    const withDiff = rows.filter(r => r.group === 'posture' && r.status !== 'skipped');
    if (!withDiff.length) return 'We could compare the overall proportions of your two photos. A few posture measures were not clearly visible, so they were left out rather than guessed.';
    const notable = withDiff.filter(r => r.status === 'more').sort((a, b) => b.diff / b.tol - a.diff / a.tol).slice(0, 2);
    if (!notable.length) return 'Your posture in this photo is very close to your target photo on every measure we could read. Your plan below focuses on steady, balanced strength.';
    return `Biggest differences in your posture photo compared with the target: ${notable.map(r => r.label.toLowerCase()).join(' and ')}. ` +
      'Your movement plan below is built around these, in small, gentle steps.';
  }

  function render(root, rows, you, target, canvases, moves) {
    const posture = rows.filter(r => r.group === 'posture'), shape = rows.filter(r => r.group === 'shape');
    const missing = [];
    [['your photo', you], ['the target photo', target]].forEach(([who, m]) => {
      if (!m.avail.hips) missing.push(`hips were not clearly visible in ${who}`);
      else if (!m.avail.legs) missing.push(`legs and feet were not clearly visible in ${who}`);
    });

    const chip = r => {
      if (r.status === 'skipped') return '<span class="diff-chip diff-skip">—</span>';
      const cls = r.status === 'more' ? 'diff-more' : r.status === 'less' ? 'diff-less' : r.status === 'same' ? 'diff-same' : 'diff-shape';
      return `<span class="diff-chip ${cls}">${fmtSigned(r.diff, r)}</span>`;
    };
    const cell = (v, r) => v === null ? '<span class="muted-cell">Not visible</span>'
      : (r.group === 'posture'
        ? `<strong>${fmt(v, r)}</strong><small>${esc(r.text(v))}</small>`
        : `<strong>${fmt(v, r)}</strong>`);
    const table = list => `<div class="table-responsive"><table class="data-table scan-table"><thead><tr><th>Measure</th><th>Your photo</th><th>Target photo</th><th>Difference</th><th>What it means</th></tr></thead><tbody>` +
      list.map(r => `<tr class="${r.status === 'skipped' ? 'row-skipped' : ''}"><td data-label="Measure"><strong>${esc(r.label)}</strong></td>` +
        `<td data-label="Your photo">${cell(r.you, r)}</td><td data-label="Target photo">${cell(r.target, r)}</td>` +
        `<td data-label="Difference">${chip(r)}</td><td data-label="What it means">${esc(r.note)}</td></tr>`).join('') +
      '</tbody></table></div>';

    root.classList.remove('hidden');
    root.innerHTML =
      `<div class="movement-result-intro"><span>YOUR AURAFIT SCAN IS READY</span><h3>Here is how your two photos compare 💚</h3><p>${esc(summarize(rows))}</p></div>` +
      `<div class="scan-photos"><figure><div class="scan-canvas-slot" id="scanSlotYou"></div><figcaption>Your photo</figcaption></figure>` +
      `<figure><div class="scan-canvas-slot" id="scanSlotTarget"></div><figcaption>Target photo</figcaption></figure></div>` +
      `<p class="scan-legend"><i class="lg-sh"></i> shoulder line <i class="lg-hip"></i> hip line <i class="lg-dot"></i> detected body points</p>` +
      (missing.length ? `<div class="scan-notice scan-notice-soft"><strong>Some measures were skipped</strong><p>${esc(missing.join('; ').replace(/^./, c => c.toUpperCase()))}, so related measures were left out instead of guessed. For the fullest scan, use a full-body photo from head to feet.</p></div>` : '') +
      `<section class="posture-insights scan-section"><h4>🧍 Body posture difference</h4>` +
      `<p>Difference = your photo minus the target photo, measured as how far each is from level / upright. A positive number means your photo shows more of it. These are 2-D photo observations, not a diagnosis.</p>${table(posture)}</section>` +
      `<section class="posture-insights scan-section"><h4>📐 Body proportions</h4>` +
      `<p>Difference = target photo minus your photo. Ratios vary with camera distance and stance, so they describe the photos, not predicted body change.</p>${table(shape)}</section>` +
      `<h4 class="movement-routine-title">Your movement details</h4>` +
      `<p class="photo-help">Aim for 3–4 days a week, move slowly, and stop if anything hurts. Retake both photos in about 4 weeks with the same camera position, distance and lighting.</p>` +
      `<div class="movement-routine-grid">${moves.map((mv, i) => `<article class="movement-routine-card"><span>MOVE 0${i + 1} · ${esc(mv.area).toUpperCase()}</span><h4>${esc(mv.name)}</h4>` +
        `<p>${esc(mv.reason)}</p><ol class="move-steps">${mv.steps.map(s => `<li>${esc(s)}</li>`).join('')}</ol>` +
        `<strong>${esc(mv.dose)}</strong><small>${esc(mv.tip)}</small></article>`).join('')}</div>` +
      `<p class="photo-help">Pose landmarks only describe visible alignment in two flat photos. They cannot diagnose posture problems, measure body fat or muscle, or predict physique changes. Clothing, lighting, camera height and stance all affect results. Photos are scanned in your browser and are not uploaded. If you have an injury or health concern, ask a qualified professional before starting new movements.</p>`;

    canvases.forEach(([slotId, canvas]) => { canvas.className = 'scan-canvas'; $(slotId).appendChild(canvas); });
    root.scrollIntoView({behavior: 'smooth', block: 'start'});
  }

  /* ---------------------------------------------------------------- main entry point */
  let running = false;
  window.runPhysiqueAnalysis = async function () {
    const root = $('analysisResults');
    if (!root || running) return;
    const urls = (typeof physiquePhotoUrls !== 'undefined') ? physiquePhotoUrls : {};
    if (!urls.current || !urls.target) {
      notice(root, 'Add both photos to begin', 'Please add your photo and your target photo, then press the scan button.',
        ['Full-body, front-facing photos give the most complete results.']);
      return;
    }
    const button = document.querySelector('[onclick="runPhysiqueAnalysis()"]');
    const drops = document.querySelectorAll('.movement-photo-drop');
    const originalLabel = button ? button.textContent : '';
    running = true;
    if (button) { button.disabled = true; button.textContent = 'Scanning your photos…'; }
    drops.forEach(d => d.classList.add('is-scanning'));
    root.classList.remove('hidden');
    root.innerHTML = '<div class="scan-notice" role="status"><strong>Scanning…</strong><p>Reading body positions in both photos. This takes a few seconds.</p></div>';
    try {
      const [landmarker, youCanvas, targetCanvas] = await Promise.all([
        getLandmarker(), imageToCanvas($('currentPhotoPreview'), 'current'), imageToCanvas($('targetPhotoPreview'), 'target')
      ]);
      const youLm = detectOnCanvas(landmarker, youCanvas), targetLm = detectOnCanvas(landmarker, targetCanvas);
      const tips = ['Stand 2–3 metres from the camera so your whole body fits.', 'Use good lighting and a plain background.',
        'Keep the camera around chest height and only one person in the photo.'];
      if (!youLm) throw new ScanError('We could not find a person in your photo', 'The scanner did not detect a body in your current photo.', tips);
      if (!targetLm) throw new ScanError('We could not find a person in the target photo', 'The scanner did not detect a body in the target photo.', tips);
      const you = analyzePose(youLm, youCanvas.width, youCanvas.height);
      const target = analyzePose(targetLm, targetCanvas.width, targetCanvas.height);
      if (!you.avail.shoulders || !target.avail.shoulders) {
        throw new ScanError('We need to see the shoulders',
          `The shoulders were not clearly visible in ${!you.avail.shoulders && !target.avail.shoulders ? 'both photos' : (!you.avail.shoulders ? 'your photo' : 'the target photo')}.`,
          ['Use a photo that shows at least your head, shoulders and hips (a full-body photo is best).', ...tips.slice(1)]);
      }
      const rows = compare(you, target);
      const moves = pickMoves(you, target);
      const cYou = document.createElement('canvas'), cTarget = document.createElement('canvas');
      drawAnnotated(cYou, youCanvas, you); drawAnnotated(cTarget, targetCanvas, target);
      render(root, rows, you, target, [['scanSlotYou', cYou], ['scanSlotTarget', cTarget]], moves);
    } catch (error) {
      if (error instanceof ScanError) notice(root, error.title, error.message, error.tips);
      else {
        console.warn('Unexpected scan problem:', error);
        notice(root, 'The scan could not finish', 'Something unexpected happened while reading the photos.',
          ['Refresh the page with Ctrl+F5 and try again.', 'If it keeps happening, try two different photos.']);
      }
    } finally {
      running = false;
      drops.forEach(d => d.classList.remove('is-scanning'));
      if (button) { button.disabled = false; button.textContent = originalLabel; }
    }
  };

  window.AuraPose = {analyzePose, compare, pickMoves, render, ScanError};
})();
