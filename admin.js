// The admin page: Supabase Auth sign-in (password grant, no library), the `admin` Edge Function for the users with
// their licenses and PCs, and GitHub's public releases API for the downloads. The access token lives in
// sessionStorage for this tab only. The tabs (#users, #user/<id>, #ads, #policy, #settings) are routed here; the
// views other than Users are in admin-views.js, which gets the helpers through window.CSAdmin.
(function () {
  const cfg = window.CS_CONFIG;
  const FN = `${cfg.supabaseUrl}/functions/v1/admin`;
  const REF = cfg.supabaseUrl.replace(/^https?:\/\//, "").split(".")[0];
  const DAY = 86400000;
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  let token = sessionStorage.getItem("cs_admin_token") || "";
  let users = [];
  let usage = null; // what the apps reported, by user id (null = the reporting tables are not deployed yet)
  let releases = null; // GitHub releases, newest first (null = not fetched yet)
  let latest = ""; // the latest release's version, e.g. "0.1.9"
  let statusFilter = "all";

  function show(el, html, kind) {
    el.className = `note ${kind || ""}`;
    el.innerHTML = html;
    el.classList.remove("hidden");
  }
  function hide(el) {
    el.classList.add("hidden");
  }
  // the message of an error, as HTML (an error made here may carry its own markup)
  const msg = (e) => (e && e.html ? e.message : esc(e && e.message ? e.message : String(e)));

  async function signIn(email, password) {
    const r = await fetch(`${cfg.supabaseUrl}/auth/v1/token?grant_type=password`, {
      method: "POST",
      headers: { apikey: cfg.publishableKey, "Content-Type": "application/json" },
      body: JSON.stringify({ email, password }),
    });
    const body = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(body.error_description || body.msg || body.message || `Sign-in failed (${r.status})`);
    return body.access_token;
  }

  async function call(action, payload) {
    const r = await fetch(FN, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, apikey: cfg.publishableKey, "Content-Type": "application/json" },
      body: JSON.stringify({ action, ...(payload || {}) }),
    });
    const body = await r.json().catch(() => ({}));
    if (r.status === 401) {
      signOut();
      throw new Error("Your session ended. Sign in again.");
    }
    if (r.status === 404) {
      const e = new Error(
        `The admin backend is not deployed on this Supabase project yet. On the build PC, in the bluxtech-studio folder, run ` +
          `<code>npx supabase login</code> once, then <code>.\\installer\\deploy_supabase.ps1 -ProjectRef ${esc(REF)} -AdminEmail you@example.com</code> ` +
          `with the email you sign in to the app with. It deploys the function, the tables and makes that account an admin.`
      );
      e.html = true;
      throw e;
    }
    if (!r.ok && /could not find the function|schema cache/i.test(body.message || "")) {
      const e = new Error(
        `This part needs the newest database update. On the build PC, in the bluxtech-studio folder, run ` +
          `<code>.\\installer\\deploy_supabase.ps1 -ProjectRef ${esc(REF)}</code>.`
      );
      e.html = true;
      throw e;
    }
    if (!r.ok) throw new Error(body.message || `${action} failed (${r.status})`);
    return body;
  }

  function signOut() {
    token = "";
    sessionStorage.removeItem("cs_admin_token");
    $("panel").classList.add("hidden");
    $("login").classList.remove("hidden");
    $("signout").classList.add("hidden");
    $("who").textContent = "";
  }

  // ---- number helpers
  const money = (n) => `$${(Number(n) || 0).toFixed((Number(n) || 0) >= 100 ? 0 : 2)}`;
  function hours(sec) {
    const m = Math.round((Number(sec) || 0) / 60);
    return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, "0")}`;
  }

  // ---- time helpers
  const fmtDate = (s) => (s ? new Date(s).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" }) : "–");
  function ago(s) {
    if (!s) return "never";
    const d = (Date.now() - new Date(s).getTime()) / DAY;
    if (d < 1) return "today";
    if (d < 2) return "yesterday";
    if (d < 14) return `${Math.floor(d)} d ago`;
    if (d < 60) return `${Math.floor(d / 7)} w ago`;
    return fmtDate(s);
  }
  function ends(s) {
    if (!s) return "no end";
    const d = Math.ceil((new Date(s).getTime() - Date.now()) / DAY);
    if (d < 0) return `ended ${fmtDate(s)}`;
    if (d === 0) return "ends today";
    return `ends ${fmtDate(s)} · ${d} d left`;
  }
  const seenThisWeek = (d) => d.last_seen && Date.now() - new Date(d.last_seen).getTime() < 7 * DAY;

  // ---- status: the license's live status, "none" for an account without a license yet
  const STATUS = {
    all: { label: "Users", tone: "" },
    active: { label: "Licensed", tone: "ok" },
    trial: { label: "On trial", tone: "ok" },
    expired: { label: "Expired", tone: "warn" },
    suspended: { label: "Suspended", tone: "bad" },
    none: { label: "No license yet", tone: "" },
  };
  const statusOf = (u) => (u.license ? u.license.status : "none");
  const statusText = (u) => (u.license ? u.license.status : "no license yet");
  const devicesOf = (u) => (u.license ? u.license.devices : []);

  // ---- the overview: stat tiles (filters), PCs by version, downloads
  function stats() {
    const by = { all: users.length, active: 0, trial: 0, expired: 0, suspended: 0, none: 0 };
    const versions = new Map();
    let pcs = 0;
    let pcsWeek = 0;
    for (const u of users) {
      const st = statusOf(u);
      by[st] = (by[st] || 0) + 1;
      for (const d of devicesOf(u)) {
        pcs++;
        if (seenThisWeek(d)) pcsWeek++;
        const v = d.app_version || "unknown";
        versions.set(v, (versions.get(v) || 0) + 1);
      }
    }
    return { by, pcs, pcsWeek, versions };
  }

  const vnum = (v) => String(v).split(".").map((x) => parseInt(x, 10) || 0);
  const vcmp = (a, b) => {
    const x = vnum(a), y = vnum(b);
    for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] || 0) !== (y[i] || 0)) return (y[i] || 0) - (x[i] || 0);
    return 0;
  };

  function renderOverview() {
    const s = stats();
    const tiles = ["all", "active", "trial", "expired", "suspended", "none"].map((k) => {
      const on = statusFilter === k;
      const dot = STATUS[k].tone ? `<span class="dot ${STATUS[k].tone}" aria-hidden="true"></span>` : "";
      return `<button type="button" class="stat" data-status="${k}" aria-pressed="${on}"><span class="v">${s.by[k] || 0}</span><span class="l">${dot}${STATUS[k].label}</span></button>`;
    });
    tiles.push(`<div class="stat plain"><span class="v">${s.pcs}</span><span class="l">PCs activated</span><span class="c">${s.pcsWeek} seen this week</span></div>`);
    if (usage) {
      const all = Object.values(usage);
      const sum = (k) => all.reduce((n, u) => n + (Number(u[k]) || 0), 0);
      const late = sum("ads_late");
      tiles.push(`<a class="stat" href="#ads"><span class="v">${sum("ads")}</span><span class="l">Ads made</span><span class="c">${sum("ads") - sum("ads_with_id")} without Meta ID${late ? ` · <b class="bad-text">${late} late</b>` : ""}</span></a>`);
      tiles.push(`<div class="stat plain"><span class="v">${money(sum("cost_30d"))}</span><span class="l">Claude cost · 30 d</span><span class="c">${money(sum("cost_usd"))} in all</span></div>`);
    }
    $("stats").innerHTML = tiles.join("");

    const vs = [...s.versions.entries()].sort((a, b) => vcmp(a[0], b[0]));
    const max = Math.max(1, ...vs.map((x) => x[1]));
    $("versions").innerHTML = vs
      .map(([v, n]) => {
        const tag = latest && v === latest ? ' <span class="tag ok">latest</span>' : latest && v !== "unknown" && vcmp(v, latest) > 0 ? ' <span class="tag warn">behind</span>' : "";
        return `<span>${esc(v)}${tag}</span><span class="bar" aria-hidden="true"><i style="width: ${Math.round((n / max) * 100)}%"></i></span><span>${n} PC${n === 1 ? "" : "s"}</span>`;
      })
      .join("");
    $("versions-empty").classList.toggle("hidden", vs.length > 0);

    if (releases) {
      $("downloads").innerHTML = releases
        .slice(0, 8)
        .map((r) => {
          const a = (r.assets || []).find((x) => /setup\.exe$/i.test(x.name));
          const v = String(r.tag_name || "").replace(/^v/, "");
          const tag = v === latest ? ' <span class="tag ok">latest</span>' : r.prerelease ? ' <span class="tag">pre-release</span>' : "";
          return `<span>${esc(v)}${tag}</span><span class="d">${fmtDate(r.published_at)}</span><span>${a ? a.download_count : "–"}</span>`;
        })
        .join("");
      $("latest-note").textContent = latest ? `Latest release: ${latest}` : "";
    } else {
      $("downloads").innerHTML = `<span class="tiny" style="grid-column: 1 / -1">${releases === null ? "Asking GitHub…" : "GitHub did not answer; the counts are on the releases page."}</span>`;
    }
  }

  async function loadReleases() {
    if (releases) return;
    try {
      const r = await fetch(`https://api.github.com/repos/${cfg.repo}/releases?per_page=12`, { headers: { Accept: "application/vnd.github+json" } });
      if (!r.ok) throw new Error(`GitHub answered ${r.status}`);
      releases = await r.json();
      const stable = releases.find((x) => !x.prerelease && !x.draft);
      latest = stable ? String(stable.tag_name || "").replace(/^v/, "") : "";
    } catch (e) {
      releases = false;
      console.warn(e);
    }
    renderOverview();
  }

  // ---- the users table
  const tone = (st) => (STATUS[st] ? STATUS[st].tone : "");

  function render() {
    renderOverview();
    const q = $("filter").value.trim().toLowerCase();
    const rows = users.filter(
      (u) =>
        (statusFilter === "all" || statusOf(u) === statusFilter) &&
        (!q || u.email.toLowerCase().includes(q) || devicesOf(u).some((d) => String(d.name || "").toLowerCase().includes(q)))
    );
    $("count").textContent = rows.length === users.length ? `· ${users.length}` : `· ${rows.length} of ${users.length}`;
    $("users-empty").classList.toggle("hidden", rows.length > 0 || users.length === 0);
    $("users").innerHTML = rows
      .map((u) => {
        const l = u.license;
        const st = statusOf(u);
        const plan = l ? `${esc(l.plan)} · ${ends(l.expires_at)}` : "trial starts at first sign-in";
        const pcs = l
          ? `${l.devices.length} / ${l.max_devices}` +
            l.devices
              .map(
                (d) =>
                  `<div class="tiny">${esc(d.name)} · ${esc(d.app_version || "?")}${latest && d.app_version && d.app_version !== latest ? ' <span class="tag warn">behind</span>' : ""} · ${ago(d.last_seen)} <a href="#" data-act="device" data-id="${u.id}" data-device="${d.id}">free</a></div>`
              )
              .join("")
          : "–";
        const us = usage && usage[u.id];
        const made = !usage
          ? "–"
          : us
            ? `${us.products} product${us.products === 1 ? "" : "s"} · ${us.ads} ad${us.ads === 1 ? "" : "s"}` +
              (us.ads_late ? ` <span class="tag bad">${us.ads_late} late</span>` : us.ads > us.ads_with_id ? ` <span class="tag warn">${us.ads - us.ads_with_id} no ID</span>` : "") +
              `<div class="tiny">${money(us.cost_30d)} Claude · 30 d</div>`
            : '<span class="tiny">nothing yet</span>';
        return `<tr data-id="${u.id}">
          <td><a class="plain" href="#user/${u.id}">${esc(u.email)}</a>${u.admin ? ' <span class="tag">admin</span>' : ""}${u.confirmed ? "" : ' <span class="tag warn">unconfirmed</span>'}<div class="tiny">since ${fmtDate(u.created_at)}</div></td>
          <td><span class="dot ${tone(st)}" aria-hidden="true"></span>${esc(statusText(u))}</td>
          <td>${plan}</td>
          <td>${pcs}</td>
          <td>${made}</td>
          <td>${ago(u.last_sign_in_at)}</td>
          <td><div class="actions">
            ${l && l.status === "suspended" ? `<button class="btn small" data-act="activate">Activate</button>` : `<button class="btn small" data-act="suspend">Suspend</button>`}
            <button class="btn small" data-act="extend">+365 days</button>
            <button class="btn small" data-act="pro">Pro</button>
            <button class="btn small" data-act="password">New password</button>
            <button class="btn small" data-act="admin">${u.admin ? "Not admin" : "Make admin"}</button>
            <button class="btn small danger" data-act="delete">Delete</button>
          </div></td>
        </tr>`;
      })
      .join("");
  }

  async function load() {
    hide($("panel-msg"));
    try {
      const r = await call("list");
      users = r.users;
      usage = r.usage || null;
      $("who").textContent = r.me.email;
      $("signout").classList.remove("hidden");
      $("login").classList.add("hidden");
      hide($("login-msg"));
      $("panel").classList.remove("hidden");
      render();
      loadReleases();
      route();
    } catch (e) {
      // the panel is only shown once a list arrived: before that, the login card carries the message
      const target = $("panel").classList.contains("hidden") ? $("login-msg") : $("panel-msg");
      show(target, msg(e), "err");
    }
  }

  $("login-form").addEventListener("submit", async (ev) => {
    ev.preventDefault();
    show($("login-msg"), "Signing in…");
    try {
      token = await signIn($("email").value.trim(), $("password").value);
      sessionStorage.setItem("cs_admin_token", token);
      $("password").value = "";
      await load();
    } catch (e) {
      show($("login-msg"), msg(e), "err");
    }
  });
  $("signout").addEventListener("click", (ev) => {
    ev.preventDefault();
    signOut();
  });
  $("reload").addEventListener("click", load);
  $("filter").addEventListener("input", render);
  $("stats").addEventListener("click", (ev) => {
    const el = ev.target.closest("[data-status]");
    if (!el) return;
    statusFilter = el.dataset.status === statusFilter ? "all" : el.dataset.status;
    render();
  });

  $("add-form").addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const btn = ev.target.querySelector("button[type=submit]");
    btn.disabled = true;
    hide($("add-msg"));
    try {
      const r = await call("create", {
        email: $("new-email").value.trim(),
        password: $("new-password").value || undefined,
        plan: $("new-plan").value,
        days: $("new-days").value,
        devices: $("new-devices").value,
      });
      show($("add-msg"), `Added <b>${esc(r.user.email)}</b>. Password, shown once: <code class="pw">${esc(r.password)}</code> · give it with the download link.`, "ok");
      $("new-email").value = "";
      $("new-password").value = "";
      await load();
    } catch (e) {
      show($("add-msg"), msg(e), "err");
    } finally {
      btn.disabled = false;
    }
  });

  $("users").addEventListener("click", async (ev) => {
    const el = ev.target.closest("[data-act]");
    if (!el) return;
    ev.preventDefault();
    const tr = el.closest("tr");
    const u = users.find((x) => x.id === (el.dataset.id || tr.dataset.id));
    if (!u) return;
    const act = el.dataset.act;
    hide($("panel-msg"));
    try {
      if (act === "delete") {
        if (!confirm(`Delete ${u.email}? The account, its license and its PCs are removed for good.`)) return;
        await call("delete", { id: u.id });
      } else if (act === "suspend") {
        if (!confirm(`Suspend ${u.email}? The app stops working for them until you activate again.`)) return;
        await call("license", { email: u.email, status: "suspended" });
      } else if (act === "activate") {
        await call("license", { email: u.email, status: "active" });
      } else if (act === "extend") {
        await call("license", { email: u.email, days: 365 });
      } else if (act === "pro") {
        await call("license", { email: u.email, plan: "pro", days: 365 });
      } else if (act === "password") {
        if (!confirm(`Make a new password for ${u.email}? The old one stops working.`)) return;
        const r = await call("password", { id: u.id });
        show($("panel-msg"), `New password for <b>${esc(u.email)}</b>, shown once: <code class="pw">${esc(r.password)}</code>`, "ok");
      } else if (act === "admin") {
        await call("admin", { id: u.id, admin: !u.admin });
      } else if (act === "device") {
        if (!confirm(`Free this PC's slot for ${u.email}? They sign in again on that PC to use it.`)) return;
        await call("device", { id: u.id, device_id: el.dataset.device });
      }
      await load();
    } catch (e) {
      show($("panel-msg"), msg(e), "err");
    }
  });

  // ---- the tabs
  const views = {}; // name -> { show(arg) }, registered by admin-views.js
  function route() {
    if ($("panel").classList.contains("hidden")) return;
    const [name, arg] = (location.hash.replace(/^#/, "") || "users").split("/");
    const view = name === "users" || !views[name] ? "users" : name;
    for (const el of document.querySelectorAll(".view")) el.classList.toggle("hidden", el.id !== `view-${view}`);
    for (const a of document.querySelectorAll("#tabs a")) {
      const on = a.dataset.tab === (view === "user" ? "users" : view);
      a.classList.toggle("on", on);
      if (on) a.setAttribute("aria-current", "page");
      else a.removeAttribute("aria-current");
    }
    if (views[view]) views[view].show(arg ? decodeURIComponent(arg) : "");
  }
  window.addEventListener("hashchange", route);

  window.CSAdmin = {
    $, esc, call, show, hide, msg, money, hours, fmtDate, ago, ends, statusOf, statusText, tone,
    views, route,
    users: () => users,
    usage: () => usage,
    reloadUsers: load,
  };

  if (token) load();
})();
