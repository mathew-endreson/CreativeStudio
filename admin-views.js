// The admin page's views besides Users (admin.js routes to them): one user's usage, every ad with its Meta Ad ID,
// the Meta ad policy rules, and the app settings. Everything goes through the `admin` Edge Function.
(function () {
  const A = window.CSAdmin;
  const P = window.CSPolicy;
  const { $, esc, call, show, hide, msg, money, hours, fmtDate, ago } = A;

  const plural = (n, one, many) => `${n} ${n === 1 ? one : many || one + "s"}`;
  const secs = (s) => (s == null ? "–" : `${Math.round(Number(s))} s`);
  const productLabel = (a) =>
    `${esc(a.product_name || a.product_slug || "–")}${a.product_name_ar ? ` <span class="tiny" dir="rtl">${esc(a.product_name_ar)}</span>` : ""}`;

  // ---- one ad's Meta ID cell, the same everywhere
  function metaCell(a) {
    if (a.meta_ad_id) return `<code class="id">${esc(a.meta_ad_id)}</code><div class="tiny">since ${fmtDate(a.meta_ad_id_at)}</div>`;
    const tried = a.conflict && a.last_tried_id ? `<div class="tiny">tried <code class="id">${esc(a.last_tried_id)}</code>: another ad has it</div>` : "";
    if (a.late) return `<span class="tag bad">late · no ID</span>${tried}`;
    return `<span class="tag warn">no ID yet</span>${tried}`;
  }

  // ---- the ads table rows (Ads tab, and a user's page without the User column)
  function adRows(ads, withUser) {
    const cols = withUser ? 6 : 5;
    return ads
      .map(
        (a) => `<tr class="ad" data-ad="${a.id}" tabindex="0" aria-expanded="false">
          <td>${esc(a.name || a.ad_key)}<div class="tiny">${esc(a.ad_key)} · ${esc(a.kind)}${a.policy_blocked ? ` · ${plural(a.policy_blocked, "blocked line")} in its footage` : ""}</div></td>
          ${withUser ? `<td><a class="plain" href="#user/${a.user_id}">${esc(a.email)}</a></td>` : ""}
          <td>${productLabel(a)}</td>
          <td>${metaCell(a)}</td>
          <td>${fmtDate(a.first_rendered_at)}<div class="tiny">${plural(a.renders, "render")}${a.renders > 1 ? ` · last ${ago(a.last_rendered_at)}` : ""}</div></td>
          <td class="num">${secs(a.duration_s)}</td>
        </tr><tr class="ad-detail hidden" data-for="${a.id}"><td colspan="${cols}"></td></tr>`
      )
      .join("");
  }

  // a click on an ad row opens its Meta ID history and renders below it
  async function toggleAd(tr) {
    const detail = tr.nextElementSibling;
    const open = detail.classList.toggle("hidden") === false;
    tr.setAttribute("aria-expanded", String(open));
    if (!open || detail.dataset.loaded) return;
    const cell = detail.firstElementChild;
    cell.innerHTML = '<span class="tiny">Loading…</span>';
    try {
      const r = await call("ad", { id: tr.dataset.ad });
      const hist = r.history.length
        ? r.history
            .map(
              (h) =>
                `<div>${fmtDate(h.at)} <span class="tiny">${new Date(h.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</span> · ` +
                `${h.old_id ? `<code class="id">${esc(h.old_id)}</code>` : "none"} → ${h.new_id ? `<code class="id">${esc(h.new_id)}</code>` : "cleared"}` +
                `${h.conflict ? ' <span class="tag bad">refused: another ad has it</span>' : ""}</div>`
            )
            .join("")
        : '<span class="tiny">No Meta ID was ever given.</span>';
      const rend = r.renders.length
        ? r.renders.map((x) => `<div>${fmtDate(x.at)} <span class="tiny">${esc(x.app_version || "?")}</span></div>`).join("")
        : '<span class="tiny">No render reported (the ad came before reporting).</span>';
      cell.innerHTML = `<div class="two"><div><h3 class="sub" style="margin-top: 4px">Meta ID history</h3>${hist}</div><div><h3 class="sub" style="margin-top: 4px">Renders</h3>${rend}</div></div>`;
      detail.dataset.loaded = "1";
    } catch (e) {
      cell.innerHTML = `<span class="bad-text">${msg(e)}</span>`;
    }
  }
  function adTableEvents(tbody) {
    tbody.addEventListener("click", (ev) => {
      if (ev.target.closest("a")) return;
      const tr = ev.target.closest("tr.ad");
      if (tr) toggleAd(tr);
    });
    tbody.addEventListener("keydown", (ev) => {
      const tr = ev.target.closest("tr.ad");
      if (tr && (ev.key === "Enter" || ev.key === " ")) {
        ev.preventDefault();
        toggleAd(tr);
      }
    });
  }

  // ================================================================ one user
  const userView = $("view-user");
  async function showUser(id) {
    const u = A.users().find((x) => x.id === id);
    userView.innerHTML = `<div class="glass card"><a class="plain" href="#users">← Users</a><p class="muted">Loading…</p></div>`;
    if (!u) {
      userView.innerHTML = `<div class="glass card"><a class="plain" href="#users">← Users</a><p class="muted">No such user.</p></div>`;
      return;
    }
    let d;
    try {
      d = await call("user", { id });
    } catch (e) {
      userView.innerHTML = `<div class="glass card"><a class="plain" href="#users">← Users</a><div class="note err" style="margin-top: 12px">${msg(e)}</div></div>`;
      return;
    }
    const us = (A.usage() || {})[id] || { products: 0, ads: 0, ads_with_id: 0, ads_late: 0, renders: 0, jobs: 0, cost_usd: 0, cost_30d: 0, seconds: 0, jobs_30d: 0 };
    const l = u.license;
    const st = A.statusOf(u);
    const failed = d.by_stage.reduce((n, s) => n + (s.failed || 0), 0);
    const tiles = [
      [us.products, "Products", ""],
      [us.ads, "Ads", `${us.ads_with_id} with Meta ID`],
      [us.ads_late, "Late Meta IDs", us.ads_late ? "new renders paused on their PC" : "none", us.ads_late ? "bad" : ""],
      [us.renders, "Renders", ""],
      [us.jobs, "Jobs", `${us.jobs_30d} in 30 d${failed ? ` · ${failed} not done` : ""}`],
      [money(us.cost_usd), "Claude cost", `${money(us.cost_30d)} in 30 d`],
      [hours(us.seconds), "Time in jobs", ""],
    ]
      .map(([v, l2, c, t]) => `<div class="stat plain"><span class="v ${t ? "bad-text" : ""}">${v}</span><span class="l">${l2}</span>${c ? `<span class="c">${c}</span>` : ""}</div>`)
      .join("");

    const maxDay = Math.max(0.01, ...d.by_day.map((x) => Number(x.cost_usd) || 0));
    const days = d.by_day.length
      ? d.by_day
          .map((x) => `<span>${new Date(x.day + "T00:00:00Z").toLocaleDateString(undefined, { month: "short", day: "numeric", timeZone: "UTC" })}</span><span class="bar" aria-hidden="true"><i style="width: ${Math.round(((Number(x.cost_usd) || 0) / maxDay) * 100)}%"></i></span><span>${money(x.cost_usd)} · ${plural(x.jobs, "job")}</span>`)
          .join("")
      : "";
    const stages = d.by_stage.length
      ? d.by_stage
          .map((s) => `<span>${esc(s.stage || s.job_kind || "other")}${s.stage && s.job_kind && s.job_kind !== "claude" ? ` <span class="tiny">${esc(s.job_kind)}</span>` : ""}</span><span class="d">${plural(s.jobs, "job")}${s.failed ? ` · ${s.failed} not done` : ""} · ${hours(s.seconds)}</span><span>${money(s.cost_usd)}</span>`)
          .join("")
      : "";
    const products = d.products.length
      ? `<table><thead><tr><th>Product</th><th>Kind</th><th>Ads</th><th>Claude cost</th><th>First seen</th><th>Last used</th></tr></thead><tbody>${d.products
          .map((p) => `<tr><td>${esc(p.name || p.slug)}${p.name_ar ? ` <span class="tiny" dir="rtl">${esc(p.name_ar)}</span>` : ""}<div class="tiny">${esc(p.slug)}</div></td><td>${p.kind === "fresh" ? "fresh edit" : "remix batch"}</td><td>${p.ads}${p.ads > p.ads_with_id ? ` <span class="tag warn">${p.ads - p.ads_with_id} no ID</span>` : ""}</td><td class="num">${money(p.cost_usd)}</td><td>${fmtDate(p.created_at)}</td><td>${ago(p.last_seen_at)}</td></tr>`)
          .join("")}</tbody></table>`
      : '<p class="muted" style="margin: 0">No product reported yet.</p>';
    const ads = d.ads.length
      ? `<table><thead><tr><th>Ad</th><th>Product</th><th>Meta Ad ID</th><th>Rendered</th><th>Length</th></tr></thead><tbody id="user-ads">${adRows(d.ads, false)}</tbody></table>`
      : '<p class="muted" style="margin: 0">No ad reported yet.</p>';
    const jobs = d.jobs.length
      ? `<table><thead><tr><th>When</th><th>Job</th><th>Product</th><th>Status</th><th>Time</th><th>Cost</th></tr></thead><tbody>${d.jobs
          .map((j) => `<tr><td>${fmtDate(j.at)} <span class="tiny">${new Date(j.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</span></td><td>${esc(j.title || j.stage || j.job_kind)}<div class="tiny">${esc([j.job_kind, j.stage].filter(Boolean).join(" · "))}${j.app_version ? ` · ${esc(j.app_version)}` : ""}</div></td><td>${esc(j.product_slug || "–")}</td><td><span class="dot ${j.status === "done" ? "ok" : j.status === "failed" ? "bad" : "warn"}" aria-hidden="true"></span>${esc(j.status)}</td><td class="num">${hours(j.seconds)}</td><td class="num">${Number(j.cost_usd) ? money(j.cost_usd) : "–"}</td></tr>`)
          .join("")}</tbody></table>`
      : '<p class="muted" style="margin: 0">No job reported yet.</p>';

    userView.innerHTML = `
      <div class="glass card" style="margin-bottom: 14px">
        <a class="plain" href="#users">← Users</a>
        <div class="row" style="justify-content: space-between; margin: 8px 0 14px">
          <h2 style="margin: 0">${esc(u.email)}</h2>
          <span class="muted"><span class="dot ${A.tone(st)}" aria-hidden="true"></span>${esc(A.statusText(u))}${l ? ` · ${esc(l.plan)} · ${A.ends(l.expires_at)}` : ""}</span>
        </div>
        <div class="stats">${tiles}</div>
        <div class="two">
          <div><h3 class="sub">Claude cost per day · last 30 days</h3>${days ? `<div class="meter num">${days}</div>` : '<p class="tiny" style="margin: 0">Nothing in the last 30 days.</p>'}</div>
          <div><h3 class="sub">By stage, all time</h3>${stages ? `<div class="kv num">${stages}</div>` : '<p class="tiny" style="margin: 0">No job reported yet.</p>'}</div>
        </div>
      </div>
      <div class="glass card" style="margin-bottom: 14px"><h2 style="margin: 0 0 10px">Products <span class="muted">· ${d.products.length}</span></h2><div style="overflow-x: auto">${products}</div></div>
      <div class="glass card" style="margin-bottom: 14px"><h2 style="margin: 0 0 10px">Ads <span class="muted">· ${d.ads.length}</span></h2><div style="overflow-x: auto">${ads}</div></div>
      <div class="glass card"><h2 style="margin: 0 0 10px">Latest jobs</h2><div style="overflow-x: auto">${jobs}</div></div>`;
    const tb = $("user-ads");
    if (tb) adTableEvents(tb);
  }
  A.views.user = { show: showUser };

  // ================================================================ every ad
  const FILTERS = [
    ["all", "All"],
    ["with_id", "With Meta ID"],
    ["missing", "No ID yet"],
    ["late", "Late"],
    ["conflict", "Refused ID"],
  ];
  const ads = { q: "", filter: "all", list: [], total: 0, counts: null, seq: 0 };
  async function loadAds(more) {
    const seq = ++ads.seq;
    hide($("ads-msg"));
    try {
      const r = await call("ads", { q: ads.q, filter: ads.filter, limit: 100, offset: more ? ads.list.length : 0 });
      if (seq !== ads.seq) return; // a newer search answered first
      ads.list = more ? ads.list.concat(r.ads) : r.ads;
      ads.total = r.total;
      ads.counts = r.counts;
      $("ads-grace").textContent = plural(Number(r.grace_days), "day");
      renderAds();
    } catch (e) {
      if (seq === ads.seq) show($("ads-msg"), msg(e), "err");
    }
  }
  function renderAds() {
    const c = ads.counts || {};
    $("ads-filters").innerHTML = FILTERS.map(
      ([k, label]) =>
        `<button type="button" class="chip${k === "late" && c.late ? " bad" : ""}" data-filter="${k}" aria-pressed="${ads.filter === k}">${label} <b>${c[k] ?? 0}</b></button>`
    ).join("");
    $("ads-count").textContent = ads.total === ads.list.length ? `· ${ads.total}` : `· ${ads.list.length} of ${ads.total}`;
    $("ads").innerHTML = adRows(ads.list, true);
    $("ads-empty").classList.toggle("hidden", ads.list.length > 0);
    $("ads-more").classList.toggle("hidden", ads.list.length >= ads.total);
  }
  let adsTimer = 0;
  $("ads-q").addEventListener("input", () => {
    clearTimeout(adsTimer);
    adsTimer = setTimeout(() => {
      ads.q = $("ads-q").value.trim();
      loadAds(false);
    }, 250);
  });
  $("ads-filters").addEventListener("click", (ev) => {
    const b = ev.target.closest("[data-filter]");
    if (!b) return;
    ads.filter = b.dataset.filter;
    loadAds(false);
  });
  $("ads-reload").addEventListener("click", () => loadAds(false));
  $("ads-more").addEventListener("click", () => loadAds(true));
  adTableEvents($("ads"));
  A.views.ads = { show: () => loadAds(false) };

  // ================================================================ policy rules
  const pol = { shipped: null, shippedNote: "", rows: [], terms: [], merged: null, editing: null, termEditing: null };

  async function loadShipped() {
    if (pol.shipped) return;
    try {
      const r = await fetch("meta_rules.json", { cache: "no-cache" });
      if (!r.ok) throw new Error(String(r.status));
      pol.shipped = await r.json();
    } catch {
      pol.shipped = { terms: {}, rules: [] };
      pol.shippedNote = "The rules shipped with the app could not be loaded here (meta_rules.json is copied in when the website is published), so only your own rules are listed.";
    }
  }
  async function loadPolicy() {
    hide($("policy-msg"));
    try {
      const [, r] = await Promise.all([loadShipped(), call("policy")]);
      pol.rows = r.rules;
      pol.terms = r.terms;
      remerge();
      if (pol.shippedNote) show($("policy-msg"), esc(pol.shippedNote));
    } catch (e) {
      show($("policy-msg"), msg(e), "err");
    }
  }
  function remerge() {
    pol.merged = P.merge(pol.shipped, pol.rows, pol.terms);
    renderRules();
    renderTerms();
    runTry();
  }

  const sevTag = (s) => `<span class="tag ${s === "block" ? "bad" : "warn"}">${esc(s || "warn")}</span>`;
  const SOURCE = { shipped: "with the app", edited: "changed", added: "added" };
  function renderRules() {
    const q = $("rules-q").value.trim().toLowerCase();
    const rules = pol.merged.rules
      .filter((r) => !q || [r.id, r.category, r.reason, r.any].some((x) => String(x || "").toLowerCase().includes(q)))
      .sort((a, b) => (a.severity === b.severity ? a.id.localeCompare(b.id) : a.severity === "block" ? -1 : 1));
    const on = pol.merged.rules.filter((r) => r.enabled && !r.error).length;
    $("rules-count").textContent = `· ${on} on of ${pol.merged.rules.length}`;
    $("rules").innerHTML = rules
      .map((r) => {
        const src = r.row && Object.keys(r.row.body || {}).length && r.source === "shipped" ? "edited" : r.source;
        const undo =
          r.source === "added"
            ? `<button class="btn small danger" data-act="delete">Delete</button>`
            : r.row
              ? `<button class="btn small" data-act="reset" title="Back to the rule as the app ships it, switched on">Reset</button>`
              : "";
        return `<tr data-rule="${esc(r.id)}" class="${r.enabled ? "" : "off"}">
          <td><b>${esc(r.id)}</b>${r.category ? ` <span class="tiny">${esc(r.category)}</span>` : ""}<div class="tiny">${esc(r.reason || "")}</div>${r.error ? `<div class="bad-text tiny">Not used: ${esc(r.error)}</div>` : ""}</td>
          <td>${sevTag(r.severity)}</td>
          <td><span class="tag">${SOURCE[src] || src}</span>${r.row && r.row.updated_by ? `<div class="tiny">${esc(r.row.updated_by)} · ${fmtDate(r.row.updated_at)}</div>` : ""}</td>
          <td><label class="switch"><input type="checkbox" data-act="toggle" ${r.enabled ? "checked" : ""} aria-label="Rule ${esc(r.id)} on" /><span aria-hidden="true"></span></label></td>
          <td><div class="actions"><button class="btn small" data-act="edit">Edit</button>${undo}</div></td>
        </tr>`;
      })
      .join("");
  }

  function hitsHtml(hits) {
    if (!hits.length) return '<span class="tiny">Nothing caught.</span>';
    return hits
      .map((h) => `<div class="hit ${h.severity}">${sevTag(h.severity)} <span dir="auto">«${esc(h.text)}»</span> <span class="tiny">${esc(h.rule)}${h.reason ? ` · ${esc(h.reason)}` : ""}</span></div>`)
      .join("");
  }
  function runTry() {
    const t = $("try").value;
    $("try-hits").innerHTML = t.trim() && pol.merged ? hitsHtml(P.scan(t, pol.merged.rules)) : "";
  }
  $("try").addEventListener("input", runTry);
  $("rules-q").addEventListener("input", renderRules);

  async function saveRule(id, body, enabled) {
    await call("rule", { id, body, enabled });
    await loadPolicy();
  }
  $("rules").addEventListener("click", async (ev) => {
    const el = ev.target.closest("[data-act]");
    if (!el || el.dataset.act === "toggle") return;
    const id = el.closest("tr").dataset.rule;
    const r = pol.merged.rules.find((x) => x.id === id);
    hide($("policy-msg"));
    try {
      if (el.dataset.act === "edit") openEditor(r);
      else if (el.dataset.act === "reset") {
        if (!confirm(`Put «${id}» back as the app ships it, switched on?`)) return;
        await call("rule_delete", { id });
        await loadPolicy();
      } else if (el.dataset.act === "delete") {
        if (!confirm(`Delete the rule «${id}»? The apps stop using it.`)) return;
        await call("rule_delete", { id });
        await loadPolicy();
      }
    } catch (e) {
      show($("policy-msg"), msg(e), "err");
    }
  });
  $("rules").addEventListener("change", async (ev) => {
    const el = ev.target.closest('[data-act="toggle"]');
    if (!el) return;
    const id = el.closest("tr").dataset.rule;
    const r = pol.merged.rules.find((x) => x.id === id);
    hide($("policy-msg"));
    el.disabled = true;
    try {
      await saveRule(id, (r.row && r.row.body) || (r.source === "added" ? ruleFields(r) : {}), el.checked);
    } catch (e) {
      el.checked = !el.checked;
      el.disabled = false;
      show($("policy-msg"), msg(e), "err");
    }
  });

  // ---- the rule editor
  const FIELDS = ["severity", "category", "reason", "any", "near", "window", "unless", "unless_window"];
  const DEFAULTS = { window: 5, unless_window: 2 }; // what policy.py uses when a rule has none
  const ruleFields = (r) => Object.fromEntries(FIELDS.filter((k) => r[k] != null && r[k] !== "").map((k) => [k, r[k]]));
  const ed = (id) => $(`re-${id}`);

  function openEditor(r) {
    pol.editing = r ? r.id : "";
    const v = r ? ruleFields(r) : { severity: "block", window: 5, unless_window: 2 };
    const box = $("rule-editor");
    const isNew = !r;
    box.innerHTML = `
      <h2 style="margin: 0 0 4px">${isNew ? "Add a rule" : `Edit «${esc(r.id)}»`}</h2>
      <p class="muted" style="margin: 0 0 14px">${isNew ? "A new rule every app adds to the shipped ones." : r.source === "added" ? "A rule you added." : "Your change overrides the shipped rule on every app; Reset puts it back."}</p>
      <form id="re-form">
        <div class="row">
          <div class="field"><label for="re-id">Rule id (a-z, 0-9, _)</label><input id="re-id" ${isNew ? "" : "readonly"} value="${esc(r ? r.id : "")}" pattern="[a-z0-9_]{2,40}" required /></div>
          <div class="field narrow"><label for="re-severity">Severity</label><select id="re-severity"><option value="block">block</option><option value="warn">warn</option></select></div>
          <div class="field"><label for="re-category">Category</label><input id="re-category" value="${esc(v.category || "")}" placeholder="cure, claim, body …" /></div>
        </div>
        <label for="re-reason" style="margin-top: 12px">Why (shown to the user and to Claude)</label>
        <input id="re-reason" value="${esc(v.reason || "")}" />
        <label for="re-any" style="margin-top: 12px">Pattern: the words the rule looks for</label>
        <textarea id="re-any" rows="2" dir="auto" class="mono" required>${esc(v.any || "")}</textarea>
        <div class="row" style="margin-top: 12px; align-items: flex-start">
          <div class="field"><label for="re-near">Only near (optional): another pattern that must be close</label><textarea id="re-near" rows="2" dir="auto" class="mono">${esc(v.near || "")}</textarea></div>
          <div class="field narrow"><label for="re-window">Within words</label><input id="re-window" type="number" min="1" max="40" value="${esc(v.window ?? 5)}" /></div>
        </div>
        <div class="row" style="margin-top: 12px; align-items: flex-start">
          <div class="field"><label for="re-unless">Unless (optional): a pattern close by that cancels it</label><textarea id="re-unless" rows="2" dir="auto" class="mono">${esc(v.unless || "")}</textarea></div>
          <div class="field narrow"><label for="re-unless_window">Within words</label><input id="re-unless_window" type="number" min="1" max="40" value="${esc(v.unless_window ?? 2)}" /></div>
        </div>
        <label for="re-try" style="margin-top: 12px">Try it</label>
        <textarea id="re-try" rows="2" dir="auto" placeholder="A sentence this rule should catch, or should leave alone"></textarea>
        <div id="re-check" class="hits" aria-live="polite"></div>
        <div class="row" style="margin-top: 14px">
          <button class="btn primary" type="submit">Save</button>
          <button class="btn" type="button" id="re-cancel">Cancel</button>
        </div>
      </form>`;
    ed("severity").value = v.severity || "block";
    box.classList.remove("hidden");
    box.scrollIntoView({ behavior: "smooth", block: "start" });
    for (const k of ["any", "near", "unless", "window", "unless_window", "try", "severity"]) ed(k).addEventListener("input", checkDraft);
    ed("cancel").addEventListener("click", closeEditor);
    ed("form").addEventListener("submit", submitDraft);
    checkDraft();
    (isNew ? ed("id") : ed("any")).focus({ preventScroll: true });
  }
  function closeEditor() {
    pol.editing = null;
    $("rule-editor").classList.add("hidden");
    $("rule-editor").innerHTML = "";
  }
  function draft() {
    const d = { id: ed("id").value.trim() };
    for (const k of FIELDS) {
      const raw = ed(k).value.trim();
      if (raw === "") continue;
      d[k] = k === "window" || k === "unless_window" ? Number(raw) : raw;
    }
    // a window only means something with its pattern, and the app's defaults (5, 2) need not be stored
    if (!d.near || d.window === DEFAULTS.window) delete d.window;
    if (!d.unless || d.unless_window === DEFAULTS.unless_window) delete d.unless_window;
    return d;
  }
  /** The draft compiled the way the app will, or {error}. */
  function compileDraft(d) {
    const one = P.merge({ terms: pol.merged.terms, rules: [] }, [{ id: d.id || "draft", body: d, enabled: true }], []).rules[0];
    return one;
  }
  function checkDraft() {
    const d = draft();
    const r = compileDraft(d);
    const out = $("re-check");
    if (r.error) {
      out.innerHTML = `<div class="bad-text">${esc(r.error)}</div>`;
      return;
    }
    const t = ed("try").value;
    out.innerHTML = t.trim() ? hitsHtml(P.scan(t, [r])) : '<span class="tiny">The pattern reads fine. Type a sentence to see what it catches.</span>';
  }
  async function submitDraft(ev) {
    ev.preventDefault();
    const d = draft();
    const r = compileDraft(d);
    if (r.error) return checkDraft();
    if (!/^[a-z0-9_]{2,40}$/.test(d.id)) return ($("re-check").innerHTML = '<div class="bad-text">The id is 2 to 40 of a-z, 0-9 and _.</div>');
    const cur = pol.merged.rules.find((x) => x.id === d.id);
    if (!pol.editing && cur) return ($("re-check").innerHTML = `<div class="bad-text">A rule «${esc(d.id)}» exists already: edit it instead.</div>`);
    // an edit of a shipped rule stores only what differs from the shipped rule
    let body = { ...d };
    delete body.id;
    if (cur && cur.shipped) {
      const changed = {};
      const val = (o, k) => String(o[k] ?? DEFAULTS[k] ?? "");
      for (const k of FIELDS) if (val(body, k) !== val(cur.shipped, k)) changed[k] = body[k] ?? DEFAULTS[k] ?? "";
      body = changed;
      // a field cleared on a shipped rule: the app merges by key, so an empty value would keep the shipped one
      const cleared = Object.entries(body).filter(([, x]) => x === "").map(([k]) => k);
      if (cleared.includes("any")) return ($("re-check").innerHTML = '<div class="bad-text">The pattern cannot be empty.</div>');
      if (cleared.length) return ($("re-check").innerHTML = `<div class="bad-text">A shipped rule's ${esc(cleared.join(", "))} cannot be emptied here: switch the rule off and add a new one instead.</div>`);
    }
    try {
      await saveRule(d.id, body, cur ? cur.enabled : true);
      closeEditor();
      show($("policy-msg"), `Saved «${esc(d.id)}». The apps use it from their next start, or within 6 hours.`, "ok");
    } catch (e) {
      $("re-check").innerHTML = `<div class="bad-text">${msg(e)}</div>`;
    }
  }
  $("rule-add").addEventListener("click", () => openEditor(null));

  // ---- shared pieces (terms)
  function renderTerms() {
    const shipped = (pol.shipped && pol.shipped.terms) || {};
    const rows = new Map(pol.terms.map((t) => [t.name, t]));
    const names = [...new Set([...Object.keys(shipped), ...rows.keys()])].sort();
    $("terms").innerHTML = names
      .map((n) => {
        const row = rows.get(n);
        const from = row ? (n in shipped ? "changed" : "added") : "with the app";
        const pat = row ? row.pattern : shipped[n];
        return `<tr data-term="${esc(n)}"><td><b>{${esc(n)}}</b></td><td><div class="clip mono" dir="auto" title="${esc(pat)}">${esc(pat)}</div></td><td><span class="tag">${from}</span></td>
          <td><div class="actions"><button class="btn small" data-act="edit">Edit</button>${row ? `<button class="btn small ${n in shipped ? "" : "danger"}" data-act="drop">${n in shipped ? "Reset" : "Delete"}</button>` : ""}</div></td></tr>`;
      })
      .join("");
  }
  $("terms").addEventListener("click", async (ev) => {
    const el = ev.target.closest("[data-act]");
    if (!el) return;
    const name = el.closest("tr").dataset.term;
    hide($("policy-msg"));
    if (el.dataset.act === "edit") return openTerm(name);
    const inUse = pol.merged.rules.filter((r) => ["any", "near", "unless"].some((k) => String(r[k] || "").includes(`{${name}}`)));
    const shipped = name in ((pol.shipped && pol.shipped.terms) || {});
    if (!shipped && inUse.length) return show($("policy-msg"), `«${esc(name)}» is used by ${esc(inUse.map((r) => r.id).join(", "))}: change those rules first.`, "err");
    if (!confirm(shipped ? `Put {${name}} back as the app ships it?` : `Delete {${name}}?`)) return;
    try {
      await call("term_delete", { name });
      await loadPolicy();
    } catch (e) {
      show($("policy-msg"), msg(e), "err");
    }
  });
  function openTerm(name) {
    const box = $("term-editor");
    const cur = pol.merged.terms[name] ?? "";
    box.innerHTML = `<form id="te-form">
        <div class="row"><div class="field narrow" style="flex-basis: 200px"><label for="te-name">Name</label><input id="te-name" value="${esc(name || "")}" ${name ? "readonly" : ""} pattern="[a-z0-9_]{2,40}" required /></div></div>
        <label for="te-pattern" style="margin-top: 12px">Pattern</label>
        <textarea id="te-pattern" rows="4" dir="auto" class="mono" required>${esc(cur)}</textarea>
        <div id="te-check" class="hits" aria-live="polite"></div>
        <div class="row" style="margin-top: 12px"><button class="btn primary" type="submit">Save</button><button class="btn" type="button" id="te-cancel">Cancel</button></div>
      </form>`;
    box.classList.remove("hidden");
    const check = () => {
      const n = $("te-name").value.trim(), pat = $("te-pattern").value.trim();
      const terms = pol.terms.filter((t) => t.name !== n).concat([{ name: n, pattern: pat }]);
      const m = P.merge(pol.shipped, pol.rows, terms);
      const broken = m.rules.filter((r) => r.error && String([r.any, r.near, r.unless].join(" ")).includes(`{${n}}`));
      let err = "";
      try {
        P.pyToJs(P.normPattern(pat));
      } catch (e) {
        err = e.message;
      }
      $("te-check").innerHTML = err || broken.length
        ? `<div class="bad-text">${esc(err || `Breaks ${broken.map((r) => r.id).join(", ")}: ${broken[0].error}`)}</div>`
        : `<span class="tiny">Used by ${esc(m.rules.filter((r) => [r.any, r.near, r.unless].join(" ").includes(`{${n}}`)).map((r) => r.id).join(", ") || "no rule yet")}.</span>`;
      return !(err || broken.length);
    };
    $("te-pattern").addEventListener("input", check);
    $("te-cancel").addEventListener("click", () => box.classList.add("hidden"));
    $("te-form").addEventListener("submit", async (ev) => {
      ev.preventDefault();
      if (!check()) return;
      try {
        await call("term", { name: $("te-name").value.trim(), pattern: $("te-pattern").value.trim() });
        box.classList.add("hidden");
        await loadPolicy();
        show($("policy-msg"), `Saved {${esc($("te-name") ? $("te-name").value : "")}}.`, "ok");
      } catch (e) {
        $("te-check").innerHTML = `<div class="bad-text">${msg(e)}</div>`;
      }
    });
    check();
    $("te-pattern").focus();
  }

  A.views.policy = { show: loadPolicy };

  // ================================================================ settings
  async function loadSettings() {
    hide($("settings-msg"));
    try {
      const r = await call("policy");
      const g = r.settings.meta_id_grace_days;
      $("grace").value = g ? g.value : 3;
      $("grace-note").textContent = g && g.updated_by ? `Set by ${g.updated_by}, ${fmtDate(g.updated_at)}` : "";
    } catch (e) {
      show($("settings-msg"), msg(e), "err");
    }
  }
  $("settings-form").addEventListener("submit", async (ev) => {
    ev.preventDefault();
    hide($("settings-msg"));
    try {
      const r = await call("setting", { key: "meta_id_grace_days", value: Number($("grace").value) });
      await loadSettings();
      show($("settings-msg"), `Saved: ${plural(Number(r.setting.value), "day")}. The apps use it from their next start, or within 6 hours.`, "ok");
    } catch (e) {
      show($("settings-msg"), msg(e), "err");
    }
  });
  A.views.settings = { show: loadSettings };

  A.route();
})();
