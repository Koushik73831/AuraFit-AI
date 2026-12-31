
/* Small React island: adds daily encouragement and a hydration check-in without
   replacing AuraFit's existing DOM-driven application or changing its core flows. */
(function () {
  if (!window.React || !window.ReactDOM) return;
  const h = React.createElement;
  let KEY = "aurafit_daily_companion_v1";
  const today = new Date().toISOString().slice(0, 10);
  function readState() {
    try {
      const saved = JSON.parse(localStorage.getItem(KEY) || "{}");
      return saved.date === today ? saved : {date: today, glasses: 0, intention: ""};
    } catch (_) { return {date: today, glasses: 0, intention: ""}; }
  }
  function Companion() {
    const [state, setState] = React.useState(readState);
    const [name, setName] = React.useState("");
    React.useEffect(() => {
      const syncName = () => {
        const user = window.APP_STATE && APP_STATE.currentUser;
        setName(user && (user.full_name || user.name) ? (user.full_name || user.name).split(" ")[0] : "");
      };
      syncName();
      window.addEventListener("storage", syncName);
      return () => window.removeEventListener("storage", syncName);
    }, []);
    function update(patch) {
      setState(prev => {
        const next = {...prev, ...patch, date: today};
        localStorage.setItem(KEY, JSON.stringify(next));
        return next;
      });
    }
    const goals = ["Move a little", "Build strength", "Eat mindfully", "Rest & recover"];
    const pct = Math.min(100, Math.round(state.glasses / 8 * 100));
    return h("div", {className:"aura-companion"},
      h("section", {className:"aura-welcome"},
        h("div", {className:"aura-kicker"}, "TODAY’S FOCUS"),
        h("div", {className:"aura-intention", role:"group", "aria-label":"Today's intention"},
          goals.map(goal => h("button", {key:goal, type:"button", className:"aura-chip",
            "aria-pressed":state.intention===goal, onClick:()=>update({intention:state.intention===goal?"":goal})}, goal))),
        h("p", {className:"aura-kind-note", "aria-live":"polite"},
          state.intention ? "Today's focus: " + state.intention + ". You've got this." : "Choose a focus that feels realistic for you.")
      ),
      h("section", {className:"aura-hydration"},
        h("div", {className:"aura-water-head"}, h("strong", null, "HYDRATION")),
        h("div", {className:"aura-water-count",key:state.glasses,"aria-live":"polite"}, state.glasses + " / 8 glasses"),
        h("div", {className:"aura-water-track", role:"progressbar", "aria-valuemin":0, "aria-valuemax":8, "aria-valuenow":state.glasses, "aria-label":"Water glasses today"},
          h("div", {className:"aura-water-fill", style:{width:pct+"%"}})),
        h("div", {className:"aura-water-actions"},
          h("button", {type:"button", onClick:()=>update({glasses:Math.max(0,state.glasses-1)}), "aria-label":"Remove one glass"}, "−"),
          h("button", {type:"button", onClick:()=>update({glasses:Math.min(8,state.glasses+1)}), "aria-label":"Add one glass"}, "+ Add a glass"),
          h("button", {type:"button", className:"aura-reset", onClick:()=>update({glasses:0})}, "Reset"))
        ,h("p", {className:"aura-kind-note"}, state.glasses>=8 ? "Daily goal reached!" : " ")
      )
    );
  }
  const root = document.getElementById("aura-react-root");
  const app = ReactDOM.createRoot(root);
  window.addEventListener("aurafit:authenticated", () => {
    KEY = "aurafit_daily_companion_v1:" + APP_STATE.currentUser.id;
    app.render(h(Companion, {key:KEY}));
  });
})();
