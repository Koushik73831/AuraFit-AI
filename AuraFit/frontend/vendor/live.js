const liveEl = id => document.getElementById(id);
let noticeTimer;
function notifyAura(message) {
  if (document.body.classList.contains('auth-required')) {
    liveEl('authError').textContent = message;
    return;
  }
  const notice = liveEl('notice');
  notice.textContent = message;
  notice.classList.add('visible');
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => notice.classList.remove('visible'), 3500);
}

for (const tab of document.querySelectorAll('#authModal .modal-tab-btn')) {
  tab.addEventListener('click', () => liveEl('authError').textContent = '');
}
for (const input of document.querySelectorAll('#authModal input[type=password]')) {
  const toggle = document.createElement('button');
  toggle.type = 'button';
  toggle.className = 'reveal';
  toggle.textContent = 'Show';
  input.after(toggle);
  toggle.onclick = () => {
    input.type = input.type === 'password' ? 'text' : 'password';
    toggle.textContent = input.type === 'password' ? 'Show' : 'Hide';
  };
  input.form.onreset = () => {
    input.type = 'password';
    toggle.textContent = 'Show';
  };
}
for (const form of document.querySelectorAll('#authModal form, #profileForm')) {
  const submit = form.onsubmit;
  form.onsubmit = async event => {
    event.preventDefault();
    const button = form.querySelector('[type=submit]');
    if (button.disabled) return;
    liveEl('authError').textContent = '';
    button.disabled = true;
    button.setAttribute('aria-busy','true');
    try { await submit.call(form, event); }
    finally {
      button.disabled = false;
      button.removeAttribute('aria-busy');
    }
  };
}
const profileForm = liveEl('profileForm');
profileForm.insertAdjacentHTML('afterbegin','<div id="summary" aria-live="polite"></div><progress id="completion" aria-label="Profile completion"></progress>');
function refreshSummary() {
  const fields = [...profileForm.querySelectorAll('[required]')];
  const valid = fields.filter(field => field.validity.valid).length;
  const minutes = liveEl('profileDays').value * liveEl('profileDuration').value;
  liveEl('completion').max = fields.length;
  liveEl('completion').value = valid;
  liveEl('summary').textContent = valid + ' of ' + fields.length + ' details complete' +
    (minutes ? ' · ' + minutes + ' min of movement per week' : '');
}
profileForm.addEventListener('input', refreshSummary);
window.addEventListener('aurafit:authenticated', refreshSummary);
refreshSummary();

function attachCoach(target, sessions) {
  const schedule = [];
  let selected = -1;
  target.querySelectorAll('.workout-day').forEach((card, i) => {
    const day = sessions[i];
    const sets = day.exercises.flatMap(x => Array.from({length:Number(x.sets)}, (_, index) => ({x,index})));
    if (!sets.length) return;
    const key = 'aurafit:session:' + APP_STATE.currentUser.id + ':' + day.day;
    const signature = JSON.stringify(day.exercises.map(x => [x.name,x.simple_name,x.sets,x.reps]));
    let done = 0, deadline = 0;
    try {
      const saved = JSON.parse(localStorage.getItem(key));
      if (saved?.signature === signature && Number.isInteger(saved.done) && saved.done >= 0 && saved.done <= sets.length) {
        done = saved.done;
        deadline = saved.deadline || 0;
      }
    } catch {}
    const start = document.createElement('button');
    start.className = 'btn btn-primary sessionStart';
    card.querySelector('h3').after(start);
    schedule.push({day,start,total:sets.length,count:()=>done});
    function label() {
      if (selected >= 0) paint();
      start.textContent = done === sets.length ? '✓ Completed · Train again' :
        done ? 'Resume · ' + done + '/' + sets.length + ' sets' : 'Start workout →';
    }
    label();
    start.onclick = () => {
      const dialog = liveEl('coach');
      const advance = liveEl('advance');
      const undo = liveEl('backSet');
      let timer;
      if (done === sets.length) done = deadline = 0;
      function render() {
        clearInterval(timer);
        const current = sets[done];
        const rest = deadline > Date.now();
        const x = current?.x;
        liveEl('phase').textContent = 'DAY ' + day.day + '   /   ' + done + ' OF ' + sets.length + ' SETS';
        liveEl('setsDone').max = sets.length;
        liveEl('setsDone').value = done;
        liveEl('exercise').textContent = !current ? 'Workout complete!' : rest ? 'Rest' : x.simple_name || x.name;
        liveEl('dose').textContent = !current ? 'All sets logged on this device.' :
          (rest ? 'Up next · ' + (x.simple_name || x.name) + ' · ' : '') +
          'Set ' + (current.index + 1) + ' of ' + x.sets + ' × ' + x.reps;
        liveEl('cue').textContent = current ? x.posture_tip || x.note || 'Move comfortably.' : 'Take a moment to cool down.';
        advance.textContent = !current ? 'Finish' : rest ? 'Skip rest' : 'Complete set ✓';
        undo.disabled = !done;
        liveEl('clock').hidden = !rest;
        if (rest) {
          const tick = () => {
            const seconds = Math.ceil((deadline - Date.now()) / 1000);
            if (seconds <= 0) { deadline = 0; render(); return; }
            liveEl('clock').textContent = Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2,'0');
          };
          timer = setInterval(tick, 250);
          tick();
        }
        advance.onclick = () => {
          if (!current) return dialog.close();
          if (rest) deadline = 0;
          else {
            done++;
            deadline = done < sets.length ? Date.now() + Number(x.rest_seconds || 0)*1000 : 0;
          }
          render();
        };
        label();
        try { localStorage.setItem(key, JSON.stringify({signature,done,deadline})); }
        catch { liveEl('cue').textContent += ' Device storage unavailable.'; }
      }
      undo.onclick = () => { done--; deadline = 0; render(); };
      liveEl('exitCoach').onclick = () => dialog.close();
      dialog.onclose = () => clearInterval(timer);
      render();
      dialog.showModal();
      advance.focus();
    };
  });
  selected = Math.max(0, schedule.findIndex(s => s.count() < s.total));
  function paint() {
    const s = schedule[selected];
    if (!s) return;
    const pct = Math.round(100*s.count()/s.total);
    liveEl('upNext').textContent = s.day.focus_label || s.day.focus;
    liveEl('sessionInfo').textContent = 'Day ' + s.day.day + '   •   ' + APP_STATE.profile.duration + ' min   •   ' + s.day.exercises.length + ' exercises';
    liveEl('arc').style.strokeDashoffset = 100-pct;
    liveEl('setPercent').textContent = pct+'%';
    liveEl('roundInfo').textContent = s.count() + ' of ' + s.total + ' sets';
    liveEl('launch').textContent = (pct===100?'Train again':s.count()?'Resume workout':'Start workout')+'   →';
    liveEl('launch').onclick = () => s.start.click();
    liveEl('days').replaceChildren(...schedule.map((item,i) => {
      const day = document.createElement('button');
      day.textContent = 'Day ' + item.day.day + (item.count()===item.total?' ✓':'');
      day.setAttribute('aria-pressed',i===selected);
      day.onclick = () => {
        selected=i;
        if (!matchMedia("(prefers-reduced-motion: reduce)").matches) {
          liveEl("upNext").animate([{opacity:0,transform:"translateX(-10px)"},{opacity:1,transform:"translateX(0)"}],{duration:320,easing:"ease-out"});
        }
        paint();
        liveEl('days').children[i].focus({preventScroll:true});
        liveEl('panelOverview').scrollIntoView({block:'start'});
      };
      return day;
    }));
  }
  paint();
}

liveEl('today').textContent = new Date().toLocaleDateString('en-US',{weekday:'long',month:'long',day:'numeric'});
function renderFuel(t) {
  liveEl('calGoal').textContent = t.target_kcal.toLocaleString()+' kcal';
  liveEl('macros').textContent = 'Protein '+t.protein_g+'g · Carbs '+t.carbs_g+'g · Fat '+t.fat_g+'g';
  liveEl('macroBars').replaceChildren(...[t.protein_g*4,t.carbs_g*4,t.fat_g*9].map(value=>{
    const bar = document.createElement('i');
    bar.style.flex = value;
    return bar;
  }));
}
