/* AuraFit add-on workflows: grocery planner, gentle diet recovery and draggable muscle focus. */
(() => {
  const pantryDraft = [];
  let priorityGroups = ["chest", "back", "quadriceps"];
  let maintainGroups = ["core"];
  const names = {chest:"Chest",shoulders:"Shoulders",back:"Back",biceps:"Biceps",triceps:"Triceps",forearms:"Forearms",core:"Core",glutes:"Glutes",quadriceps:"Quadriceps",hamstrings:"Hamstrings",calves:"Calves"};
  const $ = id => document.getElementById(id);
  const esc = value => window.escapeAura ? escapeAura(value) : String(value ?? "").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
  const signedIn = () => window.APP_STATE && APP_STATE.currentUser && APP_STATE.profile;

  function renderPantry() {
    const root = $("pantryItemsList");
    if (!root) return;
    if (!pantryDraft.length) {
      root.innerHTML = '<p class="empty-state">No groceries added yet. Add what you have at home to get started.</p>';
      return;
    }
    root.innerHTML = `<div class="pantry-table-wrap"><table class="pantry-table"><thead><tr><th>Item</th><th>Quantity</th><th>Plan</th><th></th></tr></thead><tbody>${pantryDraft.map((item,i)=>`<tr><td><strong>${esc(item.item_name)}</strong><small>${esc(item.category)}</small></td><td>${item.quantity} ${esc(item.unit)}</td><td>${item.period==="month"?"Monthly":"Weekly"}</td><td><button class="btn btn-ghost btn-sm" type="button" data-remove-pantry="${i}" aria-label="Remove ${esc(item.item_name)}">Remove</button></td></tr>`).join("")}</tbody></table></div>`;
    root.querySelectorAll("[data-remove-pantry]").forEach(btn=>btn.addEventListener("click",()=> {
      pantryDraft.splice(Number(btn.dataset.removePantry),1); renderPantry();
    }));
  }
  window.addPantryItem = function(event) {
    event.preventDefault();
    const item_name = $("pantryName").value.trim();
    const quantity = Number($("pantryQuantity").value);
    if (!item_name || !Number.isFinite(quantity) || quantity <= 0) return;
    pantryDraft.push({item_name,quantity,unit:$("pantryUnit").value,period:$("pantryPeriod").value,category:$("pantryCategory").value});
    $("pantryName").value = "";
    $("pantryQuantity").value = "1";
    renderPantry();
  };
  async function loadPantry() {
    if (!signedIn()) return;
    try {
      const data = await apiRequest("/api/pantry");
      pantryDraft.splice(0,pantryDraft.length,...(data.items || []).map(({item_name,quantity,unit,period,category})=>({item_name,quantity,unit,period,category})));
      renderPantry();
    } catch (error) {
      if ($("pantryStatus")) $("pantryStatus").textContent = error.message;
    }
  }
  window.savePantryAndBuildPlan = async function() {
    if (!signedIn()) { openAuthModal(); return; }
    const status = $("pantryStatus");
    if (status) status.textContent = "Saving your grocery list…";
    try {
      const saved = await apiRequest("/api/pantry",{method:"PUT",body:JSON.stringify({items:pantryDraft})});
      if (status) status.textContent = `${saved.saved} grocery items saved. Building meal ideas…`;
      await generateMealPlan();
      if (status) status.textContent = "Your grocery list is saved and meal ideas are refreshed.";
    } catch (error) {
      if (status) status.textContent = error.message;
    }
  };

  window.getDietRecovery = async function() {
    if (!signedIn()) { openAuthModal(); return; }
    const root = $("dietRecoveryResult");
    root.innerHTML = '<p class="photo-help">Finding a kind, realistic next step…</p>';
    try {
      const result = await apiRequest("/api/diet-recovery",{method:"POST",body:JSON.stringify({
        reason:$("dietBreakReason").value, energy_level:$("dietBreakEnergy").value
      })});
      root.innerHTML = `<div class="recovery-note"><strong>${esc(result.acknowledgement)}</strong><p>${esc(result.next_meal)}</p><h4>${esc(result.movement.title)} · ${result.movement.duration_minutes} minutes · ${esc(result.movement.intensity)}</h4><ul>${result.movement.activities.map(x=>`<li>${esc(x)}</li>`).join("")}</ul><p>${esc(result.why)}</p><small>${esc(result.safety)}</small></div>`;
    } catch (error) {
      root.innerHTML = `<p class="alert alert-warn">${esc(error.message)}</p>`;
    }
  };

  function updateMuscleUI() {
    const source = $("muscleSource");
    if (source) source.querySelectorAll("[data-muscle]").forEach(btn=>{
      const key=btn.dataset.muscle;
      const selected=priorityGroups.includes(key)||maintainGroups.includes(key);
      btn.hidden=selected;
    });
    const priority = $("musclePriorityList"), maintain=$("muscleMaintainList");
    if (priority) priority.innerHTML=priorityGroups.map(key=>`<button class="muscle-selected-chip" type="button" data-remove-muscle="${key}" title="Remove ${names[key]}">${names[key]} ×</button>`).join("") || '<small>Drop a muscle group here.</small>';
    if (maintain) maintain.innerHTML=maintainGroups.map(key=>`<button class="muscle-selected-chip" type="button" data-remove-muscle="${key}" title="Remove ${names[key]}">${names[key]} ×</button>`).join("") || '<small>Drop a muscle group here.</small>';
    document.querySelectorAll("[data-remove-muscle]").forEach(btn=>btn.onclick=()=>{
      priorityGroups=priorityGroups.filter(x=>x!==btn.dataset.removeMuscle);
      maintainGroups=maintainGroups.filter(x=>x!==btn.dataset.removeMuscle);
      updateMuscleUI();
    });
    const summary=$("muscleFocusSummary");
    if (summary) {
      if (!priorityGroups.length) summary.textContent="Choose one or more priority muscle groups.";
      else {
        const share=Math.floor(100/priorityGroups.length);
        summary.innerHTML=`<strong>Your selected training emphasis</strong><div class="muscle-share-list">${priorityGroups.map((x,i)=>`<div><span>${esc(names[x])}</span><b>${i===priorityGroups.length-1?100-share*(priorityGroups.length-1):share}%</b><i style="width:${i===priorityGroups.length-1?100-share*(priorityGroups.length-1):share}%"></i></div>`).join("")}</div>`;
      }
    }
  }
  window.allowMuscleDrop = event => { event.preventDefault(); event.currentTarget.classList.add("drag-active"); };
  window.dropMuscle = function(event,zone) {
    event.preventDefault(); event.currentTarget.classList.remove("drag-active");
    const key=event.dataTransfer.getData("text/plain");
    if (!names[key]) return;
    priorityGroups=priorityGroups.filter(x=>x!==key); maintainGroups=maintainGroups.filter(x=>x!==key);
    (zone==="priority"?priorityGroups:maintainGroups).push(key);
    updateMuscleUI();
  };
  async function loadMuscleFocus() {
    if (!signedIn()) return;
    try {
      const data=await apiRequest("/api/muscle-focus");
      priorityGroups=data.priorities || ["chest","back","legs"];
      maintainGroups=data.maintain || ["core"];
      updateMuscleUI();
    } catch (error) { console.warn("Could not load muscle focus",error); }
  }
  window.saveMuscleFocus = async function() {
    if (!signedIn()) { openAuthModal(); return; }
    if (!priorityGroups.length) {
      alert("Please choose at least one muscle group to prioritise."); return;
    }
    try {
      const result=await apiRequest("/api/muscle-focus",{method:"PUT",body:JSON.stringify({priorities:priorityGroups,maintain:maintainGroups})});
      $("muscleFocusSummary").insertAdjacentHTML("beforeend",`<p class="photo-help">${esc(result.note)} Saved.</p>`);
      if (typeof generateWorkout==="function") generateWorkout();
    } catch (error) { alert(error.message); }
  };

  /* app.js empties and restores the dashboard panels, which destroys directly-bound listeners,
     so chips use delegated listeners on document that survive any re-render. */
  function bindMuscleDrag() {
    if (window.__auraMuscleBound) return;
    window.__auraMuscleBound = true;
    document.addEventListener("dragstart", event => {
      const btn = event.target.closest && event.target.closest("#muscleSource [data-muscle]");
      if (btn) event.dataTransfer.setData("text/plain", btn.dataset.muscle);
    });
    document.addEventListener("click", event => {
      const btn = event.target.closest && event.target.closest("#muscleSource [data-muscle]");
      if (!btn) return;
      const key = btn.dataset.muscle;
      if (!priorityGroups.includes(key) && !maintainGroups.includes(key)) priorityGroups.push(key);
      updateMuscleUI();
    });
    document.addEventListener("dragleave", event => {
      const zone = event.target.closest && event.target.closest("#musclePriorityZone, #muscleMaintainZone");
      if (zone) zone.classList.remove("drag-active");
    });
  }

  document.addEventListener("DOMContentLoaded",()=>{
    bindMuscleDrag();
    updateMuscleUI();
    if (signedIn()) { loadPantry(); loadMuscleFocus(); }
  });
  window.addEventListener("aurafit:authenticated",()=>{updateMuscleUI();renderPantry();loadPantry();loadMuscleFocus();});
})();
