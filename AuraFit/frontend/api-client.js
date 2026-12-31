/* AuraFit frontend API integration. The FastAPI server is the source of truth. */
const AURAFIT_API = '';
const apiTokenKey = 'aurafit_access_token';

async function apiRequest(path, options = {}) {
  const headers = new Headers(options.headers || {});
  const token = localStorage.getItem(apiTokenKey);
  if (token) headers.set('Authorization', `Bearer ${token}`);
  if (options.body && !(options.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  const response = await fetch(`${AURAFIT_API}${path}`, {...options, headers});
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const detail = Array.isArray(payload.detail) ? payload.detail.map(item => item.msg).join(" · ") : payload.detail;
    throw new Error(detail || payload.error || `Request failed (${response.status})`);
  }
  return payload;
}
function escapeAura(value) {
  return String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
}
function setAuraUser(user, profile) {
  APP_STATE.currentUser = user;
  APP_STATE.profile = profile || null;
  localStorage.setItem('aurafit_user', JSON.stringify(user));
  document.body.classList.remove('auth-required');
  document.querySelectorAll('#authModal form').forEach(form => form.reset());
  document.getElementById('authModal')?.classList.remove('active');
  renderAuthState();
  if (profile) populateAuraProfile(profile);
  setDashboardAccess(Boolean(profile));
  switchTab(profile ? 'overview' : 'profile', true);
  window.dispatchEvent(new Event('aurafit:authenticated'));
}
function populateAuraProfile(p) {
  const mapping = {profileAge:'age', profileSex:'sex', profileHeight:'height', profileWeight:'weight',
    profileExperience:'experience', profileGoal:'goal', profileDuration:'duration',
    profileDays:'days', profileEquipment:'equipment', profileDiet:'diet'};
  Object.entries(mapping).forEach(([id,key]) => {
    const el = document.getElementById(id);
    if (el && p[key] !== undefined) el.value = String(p[key]);
  });
}
window.initAuth = async function() {
  const token = localStorage.getItem(apiTokenKey);
  if (token) {
    try {
      const data = await apiRequest('/api/me');
      setAuraUser(data.user, data.profile);
      return;
    } catch (e) {
      localStorage.removeItem(apiTokenKey);
      localStorage.removeItem('aurafit_user');
    }
  }
  APP_STATE.currentUser = null;
  APP_STATE.profile = null;
  document.body.classList.add('auth-required');
  renderAuthState();
  openAuthModal();
  switchAuthTab('register');
};
window.handleSignIn = async function(e) {
  e.preventDefault();
  const email = document.getElementById('signinEmail').value.trim();
  const password = document.getElementById('signinPassword').value;
  try {
    const data = await apiRequest('/api/auth/login', {method:'POST', body:JSON.stringify({email,password})});
    localStorage.setItem(apiTokenKey, data.access_token);
    setAuraUser(data.user, data.profile);
  } catch (err) { notifyAura(err.message); }
};
window.handleRegister = async function(e) {
  e.preventDefault();
  const full_name = document.getElementById('regName').value.trim();
  const email = document.getElementById('regEmail').value.trim();
  const password = document.getElementById('regPassword').value;
  if (password.length < 10) { alert('Use at least 10 characters for your password.'); return; }
  try {
    const data = await apiRequest('/api/auth/register', {method:'POST', body:JSON.stringify({full_name,email,password})});
    localStorage.setItem(apiTokenKey, data.access_token);
    setAuraUser(data.user, null);
  } catch (err) { notifyAura(err.message); }
};
window.signOut = function() {
  localStorage.removeItem(apiTokenKey);
  localStorage.removeItem('aurafit_user');
  APP_STATE.currentUser = null; APP_STATE.profile = null;
  APP_STATE.progressLogs = [];
  setDashboardAccess(false);
  document.body.classList.add('auth-required');
  location.reload();
};
window.saveProfile = async function(e) {
  e.preventDefault();
  if (!APP_STATE.currentUser) { openAuthModal(); return; }
  const form = document.getElementById('profileForm');
  if (!form.reportValidity()) return;
  const profile = {
    age:Number(document.getElementById('profileAge').value),
    sex:document.getElementById('profileSex').value,
    height:Number(document.getElementById('profileHeight').value),
    weight:Number(document.getElementById('profileWeight').value),
    experience:document.getElementById('profileExperience').value,
    goal:document.getElementById('profileGoal').value,
    duration:Number(document.getElementById('profileDuration').value),
    days:Number(document.getElementById('profileDays').value),
    equipment:document.getElementById('profileEquipment').value,
    diet:document.getElementById('profileDiet').value
  };
  try {
    const data = await apiRequest('/api/profile', {method:'PUT', body:JSON.stringify(profile)});
    APP_STATE.profile = data.profile;
    setDashboardAccess(true);
    window.dispatchEvent(new Event('aurafit:authenticated'));
    notifyAura('Profile saved · Your plans are ready'); switchTab('overview');
  } catch (err) { notifyAura(err.message); }
};

/* Theme: cycle Light -> Dark -> System. Stored preference survives sign-in/out. */
function applyAuraTheme(mode) {
  const effective = mode === 'system'
    ? (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')
    : mode;
  APP_STATE.currentTheme = mode;
  document.documentElement.setAttribute('data-theme', effective);
  localStorage.setItem('aurafit_theme', mode);
  const btn = document.getElementById('themeToggleBtn');
  if (btn) {
    const labels = {light:'☼ Light', dark:'☾ Dark', system:'◐ Auto'};
    btn.textContent = labels[mode] || labels.light;
    btn.setAttribute('aria-label', `Current theme ${mode}. Click to change theme.`);
  }
}
window.initTheme = function() {
  const saved = localStorage.getItem('aurafit_theme') || 'light';
  applyAuraTheme(['light','dark','system'].includes(saved) ? saved : 'light');
};
window.toggleTheme = function() {
  const next = {light:'dark', dark:'system', system:'light'}[APP_STATE.currentTheme] || 'dark';
  applyAuraTheme(next);
};
window.updateThemeButton = function() { applyAuraTheme(APP_STATE.currentTheme || 'light'); };
window.matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', () => {
  if (APP_STATE.currentTheme === 'system') applyAuraTheme('system');
});

/* All generated plans are requested from the backend using the saved profile. */
window.generateWorkout = async function() {
  const target = document.getElementById('workoutContent');
  if (!target || !APP_STATE.currentUser || !APP_STATE.profile) return;
  target.innerHTML = '<p class="empty-state">Finding comfortable movement ideas for you…</p>';
  try {
    const plan = await apiRequest('/api/workout');
    const goalNames = {recomposition:'Feel fitter and stronger',hypertrophy:'Build strength and confidence',strength:'Feel stronger',fat_loss:'Feel lighter and healthier',general:'Feel healthier'};
    const placeNames = {full_gym:'Fitness centre',home_db:'Home with hand weights',bands:'Home with exercise bands',bodyweight:'Home without equipment'};
    const experienceNames = {beginner:'Just starting',intermediate:'Some experience',advanced:'Regularly active'};
    target.innerHTML = `<div class="alert alert-info"><strong>${plan.days_per_week} days each week · ${plan.session_minutes} minutes each day</strong><br>Your focus: ${escapeAura(goalNames[plan.goal] || 'Everyday movement')} · Where: ${escapeAura(placeNames[plan.equipment] || 'Your chosen space')} · Experience: ${escapeAura(experienceNames[plan.experience] || 'Your pace')}</div>` +
      plan.sessions.map(s => `<section class="workout-day"><h3 class="workout-day-title">Day ${s.day} — ${escapeAura(s.focus_label || s.focus)}</h3><div class="table-responsive"><table class="data-table"><thead><tr><th>Movement</th><th>What it works</th><th>How much</th><th>Pause</th><th>How to position your body</th></tr></thead><tbody>${s.exercises.map(x=>`<tr><td>${escapeAura(x.simple_name || x.name)}</td><td>${escapeAura(x.body_area || x.muscle)}</td><td>${x.sets} rounds × ${escapeAura(x.reps)} times</td><td>${x.rest_seconds} sec</td><td>${escapeAura(x.posture_tip || x.note || 'Move slowly and comfortably. Stop if anything hurts.')}</td></tr>`).join('')}</tbody></table></div></section>`).join('') +
      `<p class="photo-help">${escapeAura(plan.disclaimer)}</p>`;
    attachCoach(target, plan.sessions);
  } catch (err) { target.innerHTML = `<p class="empty-state">We could not load your workout: ${escapeAura(err.message)}</p>`; }
};
window.generateMealPlan = async function() {
  const target = document.getElementById('mealPlanContent');
  if (!target || !APP_STATE.currentUser || !APP_STATE.profile) return;
  target.innerHTML = '<p class="empty-state">Putting together food ideas from your profile and groceries…</p>';
  try {
    const [data, pantryPlan] = await Promise.all([
      apiRequest('/api/nutrition'),
      apiRequest('/api/diet-plan')
    ]);
    const t = data.targets;
    renderFuel(t);
    const values = {tdeeValue:t.target_kcal.toLocaleString(), proteinValue:`${t.protein_g}g`, carbsFatValue:`${t.carbs_g}g / ${t.fat_g}g`};
    Object.entries(values).forEach(([id,value])=>{const el=document.getElementById(id); if(el) el.textContent=value;});
    const groceryMeals = pantryPlan.meals || [];
    target.innerHTML = `<div class="alert alert-info"><strong>${t.target_kcal.toLocaleString()} kcal/day estimated</strong> · Protein ${t.protein_g}g · Carbs ${t.carbs_g}g · Fat ${t.fat_g}g<br><small>${escapeAura(t.method)}</small></div>` +
      (groceryMeals.length ? `<h3 class="grocery-plan-heading">Meals using your groceries</h3><div class="grocery-meal-grid">${groceryMeals.map(m=>`<article class="meal-card grocery-meal"><div class="meal-header"><span class="meal-name">${escapeAura(m.slot)} · ${escapeAura(m.name)}</span><span class="badge badge-emerald">Pantry match</span></div><p><strong>Ingredients available:</strong> ${m.matched_ingredients.map(escapeAura).join(', ')}</p>${m.missing_optional_ingredients?.length?`<p><strong>You may still need:</strong> ${m.missing_optional_ingredients.map(escapeAura).join(', ')}</p>`:''}<p>${escapeAura(m.steps)}</p></article>`).join('')}</div><details class="meal-schedule-details"><summary>View your ${pantryPlan.horizon_days || 7}-day ${pantryPlan.period || 'weekly'} meal rotation</summary><div class="meal-schedule-grid">${(pantryPlan.schedule||[]).map(day=>`<article class="meal-schedule-day"><h4>Day ${day.day}</h4>${day.meals.map(meal=>`<p><strong>${escapeAura(meal.slot)}:</strong> ${escapeAura(meal.name)}</p>`).join('') || '<p>Add more matching groceries for meal ideas.</p>'}</article>`).join('')}</div></details><p class="photo-help">${escapeAura(pantryPlan.message)} ${escapeAura(pantryPlan.nutrition_note)}</p>` :
      `<div class="alert alert-warn">${escapeAura(pantryPlan.message || 'Add groceries above to create ingredient-based meal ideas.')}</div>`) +
      `<h3 class="grocery-plan-heading">General meal ideas</h3>` +
      data.meals.map(m=>`<article class="meal-card"><div class="meal-header"><span class="meal-name">${escapeAura(m.slot)} — ${escapeAura(m.name)}</span><span class="meal-cals">${m.target_calories} kcal target</span></div><p>Protein ${m.protein_g}g · Carbs ${m.carbs_g}g · Fat ${m.fat_g}g</p></article>`).join('') +
      `<p class="photo-help">${escapeAura(data.note)} ${escapeAura(t.disclaimer)}</p>`;
  } catch (err) { target.innerHTML = `<p class="empty-state">We could not load your food ideas: ${escapeAura(err.message)}</p>`; }
};

/* Progress history lives in SQLite on the server, not browser localStorage. */
window.loadProgressLogsForCurrentUser = async function() {
  if (!APP_STATE.currentUser) { APP_STATE.progressLogs=[]; return; }
  try {
    const data = await apiRequest('/api/progress');
    APP_STATE.progressLogs = data.progress || [];
    renderProgressPhotoHistory();
    renderProgressChart();
  } catch (err) { console.error(err); }
};
window.renderProgressPhotoHistory = function() {
  const container = document.getElementById('progressPhotoHistory');
  if (!container) return;
  const photos = (APP_STATE.progressLogs || []).filter(x=>x.photo_data_url);
  if (!photos.length) {
    container.innerHTML = '<p class="empty-state">No progress photos yet. Upload a photo with your next check-in.</p>';
    return;
  }
  container.innerHTML = photos.map((log,i)=>`<article class="progress-photo-entry"><img src="${log.photo_data_url}" alt="Progress photo ${i+1}" loading="lazy"><strong>Check-in ${i+1}</strong><small>${escapeAura(log.logged_at)}</small><small>${log.weight_kg ? `${log.weight_kg} kg` : 'Photo check-in'}</small></article>`).join('');
};
window.renderProgressChart = function() {
  const svg = document.getElementById('progressChart');
  if (!svg) return;
  const logs = APP_STATE.progressLogs || [];
  const valid = logs.filter(x=>Number.isFinite(Number(x.weight_kg)) && x.weight_kg !== null);
  if (!valid.length) { svg.innerHTML = ''; return; }
  const vals = valid.map(x=>Number(x.weight_kg));
  const min = Math.min(...vals)-1, max = Math.max(...vals)+1, range = Math.max(1,max-min);
  const points = vals.map((v,i)=>`${40+i*(680/Math.max(1,vals.length-1))},${235-(v-min)/range*180}`).join(' ');
  svg.innerHTML = `<polyline pathLength="100" points="${points}" fill="none" stroke="#ff642e" stroke-width="3"/>` +
    valid.map((x,i)=>`<circle cx="${40+i*(680/Math.max(1,valid.length-1))}" cy="${235-(Number(x.weight_kg)-min)/range*180}" r="5" fill="#8b5cf6"><title>${escapeAura(x.logged_at)}: ${x.weight_kg} kg</title></circle>`).join('') +
    `<text x="40" y="20" fill="currentColor" font-size="12">Weight trend from ${valid.length} saved check-ins (kg)</text>`;
};
window.logProgress = async function(e) {
  e.preventDefault();
  if (!APP_STATE.currentUser) { openAuthModal(); return; }
  const form = document.getElementById('progressForm');
  if (!form.reportValidity()) return;
  const body = new FormData();
  [['weight_kg','progWeight'],['waist_cm','progWaist'],['chest_cm','progChest'],['arm_cm','progArm'],['adherence','progAdherence']].forEach(([key,id])=>{
    const value = document.getElementById(id)?.value;
    if (value !== '' && value != null) body.append(key,value);
  });
  const file = document.getElementById('progressPhotoInput')?.files?.[0];
  if (file) {
    const compressed = await compressProgressPhoto(file);
    const blob = await (await fetch(compressed)).blob();
    body.append('photo', blob, 'progress.jpg');
  }
  try {
    await apiRequest('/api/progress', {method:'POST',body});
    form.reset(); removeProgressPhoto();
    await loadProgressLogsForCurrentUser();
    notifyAura('Check-in saved');
  } catch (err) { notifyAura(err.message); }
};

/* Photo scan (MediaPipe pose + posture comparison) now lives in pose-analysis.js. */

/* Hide prototype-only metrics and ensure dashboards start empty until the profile is saved. */
document.addEventListener('DOMContentLoaded', () => {
  const fakeChart = document.getElementById('radarChart');
  if (fakeChart) fakeChart.style.display = 'none';
});


// Export the signed-in user's database records as a spreadsheet-friendly CSV.
window.exportAuraCSV = async function() {
  const token = localStorage.getItem(apiTokenKey);
  if (!token) { alert('Please sign in before exporting your data.'); openAuthModal(); return; }
  try {
    const response = await fetch('/api/export/csv', {
      headers: {Authorization: `Bearer ${token}`}
    });
    if (!response.ok) {
      const payload = await response.json().catch(() => ({}));
      throw new Error(payload.detail || `CSV export failed (${response.status})`);
    }
    const blob = await response.blob();
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'aurafit_my_data.csv';
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  } catch (error) {
    alert(`Could not export CSV: ${error.message}`);
  }
};
