// The engine's JSON, typed. Shapes follow bluxtech_engine/schemas*.py, products.py, fresh.py and the skill's batch.py.
// Every URL is relative: the engine serves this UI, so the boot cookie goes with each request (fetch, <img>, <video>, SSE).

export type ProductCard = {
  slug: string;
  name: string;
  name_ar?: string | null;
  sources?: number;
  mixes?: number;
  ads?: number;
  proposals?: number;
  analysis?: boolean;
  ads_dir?: string | null;
  todo?: string[];
  error?: string;
  not_imported?: boolean;
};

export type SourceState = {
  key: string;
  label?: string | null;
  file?: string | null;
  note?: string | null;
  copy: boolean;
  words: boolean;
  scan: boolean;
  darija?: DarijaState;
  frames?: number | null;
  duration?: number | null;
  issues: string[];
  cutouts: [number, number][];
};

export type MixState = {
  id: string;
  name: string;
  locked: boolean;
  duration: number;
  built: boolean;
  raw: boolean;
  ad: boolean;
  ad_path: string | null;
};

export type Usage = {
  claude_runs: number;
  turns: number;
  input_tokens: number;
  output_tokens: number;
  cost_usd: number;      // what the CLI reported: a resumed session's figure includes its earlier runs
  run_cost_usd: number;  // each run's own list cost, summed: the real spend
  seconds: number;
  gpt_drawings: number;
  last: { stage: string; at: string; model?: string; five_hour_utilization?: number | null; runner?: string } | null;
};

export type ProductDetail = {
  slug: string;
  dir: string;
  product: Record<string, any>;
  todo: string[];
  sources: SourceState[];
  mixes: MixState[];
  next_mix: number;
  analysis: boolean;
  proposals: boolean;
  session_id?: string | null;
  usage: Usage;
};

export type Word = { w: string; s: number; e: number; p: number };
export type Segment = { start: number; end: number; text: string; raw?: string; words: Word[] };
/** The transcript workflow: Whisper's draft, then Claude + darijadz corrects it and darija_lint checks it. */
export type DarijaState = "none" | "whisper" | "corrected";
export type TranscriptInfo = {
  state: DarijaState;
  unsure: string[];
  lint_high: number;
  lint: number;
  changed: number;
  segments: number;
  dropped: number;
  notes: { id: number; note: string }[];
  files: { txt?: string; srt?: string; doc?: string };
};

export type Scan = {
  key: string;
  fps: number;
  frames: number;
  duration: number;
  flashes: { f0: number; f1: number; t0: number; t1: number; peak_luma: number; kind: string; white: boolean; in_hook_window: boolean }[];
  cuts: { f: number; t: number; diff: number }[];
  black: { f0: number; f1: number; t0: number; t1: number }[];
  silences: { a: number; b: number; dur: number; quietest: number; db: number }[];
  titles: [number, number, number, number, number, number, string][];
  sheet: { file: string; fps: number; cols: number; tile: [number, number]; count: number };
};

export type Curves = { fps: number; luma: number[]; diff: number[]; rms_db: number[]; rms_hop: number };

export type SourceData = { key: string; state: SourceState; words: Segment[]; transcript?: TranscriptInfo; scan: Scan | null; curves: Curves | null; prepare: any };

export type Busy = { a: number; b: number; side: "L" | "R" | "T" | "both" | "full"; what: string };
export type Defect = { kind: string; a: number | null; b: number | null; note: string };
export type Line = { a0: number; a1: number; v0: number | null; v1: number | null; role: "hook" | "body" | "cta"; text: string; said?: string; can_open_body: boolean; note: string };
export type SourceAnalysis = {
  label: string;
  summary: string;
  hook_end: number;
  hook_flash: { f0: number; f1: number; white: boolean } | null;
  hook_hold: number | null;
  hook_kind: string;
  hook_needs_payoff: boolean;
  body_start: number;
  cta_start: number | null;
  offer_group: string;
  shoot: string;
  busy: Busy[];
  defects: Defect[];
  lines: Line[];
  notes: string;
  edited: string[];
};
export type Liftable = { id: string; src: string; a0: number; a1: number; v0: number | null; v1: number | null; kind: string; label: string; text: string; said?: string; why: string };

export type PSeg = { src: string; a0: number; a1: number; v0: number | null; v1: number | null; said: string; note: string; text?: string };
/** An asset a proposal plans: one of the product's pictures (`library`) or an idea no picture shows yet (`missing`).
 *  Proposals made before Nov 26 2026 also hold the old disc / pack / offer graphics. */
export type Graphic = { on: string; kind: "library" | "missing" | "disc" | "pack" | "offer"; what: string; label: string; existing: boolean };
export type Cutout = { src: string; f0: number; f1: number; frames: number; seconds: number; eta_s: number };
export type Proposal = {
  id: string;
  name: string;
  label: string;
  file_name: string;
  segs: PSeg[];
  body: number[];
  cta: number | null;
  hook_beats: boolean;
  angle: string;
  why: string;
  risks: string[];
  graphics: Graphic[];
  status: "proposed" | "rejected" | "accepted";
  picked: boolean;
  reject_reason: string;
  edited: boolean;
  round: number;
  round_note: string;
  proposed_at: string;
  duration: number;
  new_cutouts: Cutout[];
  cutout_eta_s: number;
  checks: string[];
  exists: { id: string; name: string } | null;
  built: boolean;
};
export type ProposalList = { ads: Proposal[]; next_mix: number; gpt_cap: number };
export type Analysis = {
  version: number;
  sources: Record<string, SourceAnalysis>;
  offer_groups: { id: string; label: string; sources: string[] }[];
  duplicates: { sources: string[]; note: string }[];
  liftable: Liftable[];
  notes: string;
};

export type Job = {
  id: number;
  slug: string;
  queue: "heavy" | "claude" | "light";
  kind: string;
  title: string;
  status: "queued" | "running" | "cancelling" | "done" | "failed" | "cancelled" | "interrupted" | "skipped";
  depends_on: number | null;
  grp: string | null;
  created: number;
  started: number | null;
  finished: number | null;
  progress: number | null;
  eta_s: number | null;
  error: string | null;
  result: any;
};
export type LogLine = { seq: number; ts: number; kind: string; text: string };

// ---- BluxTech Studio additions

/** desktop/supabase.config.json: the project URL and its publishable (anon) key, both public. */
export type AuthCfg = { url: string; publishableKey: string };
export type LicenseState = {
  ok: boolean;
  reason: string;
  licensing: boolean;
  device_id: string;
  grace_days: number;
  uid?: string;
  email?: string;
  plan?: string;
  status?: string;
  expires_at?: number | null;
  checked_at?: number;
  signed?: boolean;
  offline_until?: number;
};
export type AppInfo = {
  app: string;
  version: string;
  mode: "dev" | "installed";
  workspace: string;
  data: string;
  auth: AuthCfg | null;
  license: LicenseState;
  device_id: string;
  device_name: string;
  runner: "cli" | "sdk";
  tools: { claude: string | null; python: string; ffmpeg: string | null; node: string | null; hyperframes: boolean; skill: boolean };
  claude?: ClaudeAuth;
  gpt_dir: string;
  gpt_library: boolean;
};
export type EnvItem = { id: string; label: string; ok: boolean; detail: string; required: boolean; fix: string | null };
/** The Claude Code sign-in on this PC (the customer's own plan), as Claude Code itself reports it. */
export type ClaudeAuth = { signed_in: boolean; binary: boolean; own_install: boolean; email: string | null; organization: string | null; plan: string | null; checked?: string; expires?: string | null; note?: string };
export type EnvCheck = { ok: boolean; items: EnvItem[]; mode: string; workspace: string; runner: string; resources: string; claude?: ClaudeAuth };
export type Settings = {
  /** the runner in use */
  runner: "cli" | "sdk";
  /** what was chosen: automatic (the sign-in, else the key), or one of them */
  runner_choice: "auto" | "cli" | "sdk";
  model: string | null;
  effort: string | null;
  max_budget_usd: number;
  max_turns: number;
  limits: { heavy: number; claude: number; light: number };
  gpt_cap: number;
  auto_render: boolean;
  auto_update_check: boolean;
  has_api_key: boolean;
  api_key_source: "settings" | "env" | null;
};
export type LicensePayload = {
  uid: string;
  email: string;
  status: string;
  plan: string;
  expires_at: number | null;
  max_devices: number;
  device_id: string;
  device_name: string;
  token: string | null;
};
export type FolderEntry = { name: string; path: string; kind: "folder" | "video" | "image" | "other"; size?: number; duration?: number | null; fps?: number | null; w?: number | null; h?: number | null; audio_rate?: number | null };
export type Folder = { path: string; parent: string | null; entries: FolderEntry[] };
export type NewSource = { file: string; tag: "finished_ad" | "source" | "packshot" | "offer" | "illustration" | "ignore"; label: string; note: string };
export type NewProduct = {
  name: string;
  name_ar: string;
  whisper_prompt: string;
  product_dir: string;
  ads_dir: string;
  sources: NewSource[];
  offers: { label: string; photo: string; note: string }[];
  duplicates: string[];
  gpt_cap: number;
  asset_bottom?: number | null;
  name_pattern?: string;
  slug?: string | null;
};
/** One of the assets of a built ad: `graphic` is the picture's library id, `label` the words he says on it. */
export type BeatLine = { in: number; out: number; side: string; graphic: string; label: string; check?: string | null };
/** An idea he names that no picture shows: the user uploads one (GPT draws it only on request). */
export type MissingIdea = { concept: string; words?: string; src?: string; t?: number | null };
export type PictureKeywords = { darija?: string[]; ar?: string[]; fr?: string[]; en?: string[] };
/** A picture of a product's (or a fresh edit's) asset folder, as its library.json lists it. */
export type Picture = { id: string; file: string; source?: string; motion: string; concept: string; keywords: PictureKeywords; tagged: boolean; missing: boolean; problem: string };
export type PictureCounts = { pictures: number; usable: number; untagged: number };
export type PictureTag = "packshot" | "offer" | "illustration";
export type NewPicture = { file: string; tag: PictureTag; label: string; note: string };
export type ProductPictures = {
  dir: string | null;
  lib: string;
  own_library: boolean;
  assets: Picture[];
  counts: PictureCounts;
  asset_bottom: number | null;
  pending: NewPicture[];
};
export type Report = {
  out: string;
  duration: number;
  size_mb: number;
  video: string;
  loudness_before: number;
  gain_db: number;
  loudness_after: number;
  peak_dbfs: number;
  black_frames: any[];
  render_secs: number;
  render_fps: number;
  joins: number[];
  finished_at: string;
};
export type ResultMix = MixState & {
  angle: string;
  segs: PSeg[];
  body: number[];
  cta: number | null;
  build: { built_at: string; dur: number; t_body: number; t_cta: number | null; beats: number; place_warnings: string[] } | null;
  check: { times: number[]; lint_exit: number; snapshot_exit: number; files: string[] } | null;
  report: Report | null;
  beats: BeatLine[];
  revision: { changed: string[]; notes: string } | null;
  gpt_drawings: { path: string; prompt: string }[];
  unsure: string[];
  missing?: MissingIdea[];
  snaps: string[];
  sheets: string[];
  warnings: string[];
};
export type Results = { mixes: ResultMix[]; ads_dir: string | null };
export type FreshMarks = { hook_end: number; body_start: number; cta_start: number };
export type FreshResult = {
  output: string;
  duration: number;
  loudness_after: number | null;
  peak_dbfs: number | null;
  size_mb: number | null;
  black_frames: any[];
  captions: number;
  beats: { t: number; side: string; graphic: string; words: string }[];
  library_pictures: string[];
  missing?: MissingIdea[];
  gpt_drawings: { path: string; prompt: string }[];
  unsure: string[];
  notes: string;
};
export type FreshProject = {
  slug: string;
  name: string;
  footage: string;
  out_dir: string | null;
  whisper_prompt: string;
  marks: FreshMarks | null;
  created: string;
  duration: number | null;
  fps: number | null;
  frames: number | null;
  size?: string;
  dir: string;
  main: string | null;
  project: boolean;
  words: boolean;
  darija?: DarijaState;
  transcript?: TranscriptInfo;
  cutout: boolean;
  sheet: boolean;
  final_sheet: boolean;
  result: FreshResult | null;
  ad: boolean;
  ad_path: string | null;
  out_path: string;
  session_id: string | null;
  usage: Usage;
  snaps: string[];
  finished?: boolean;
  words_data?: Segment[];
  error?: string;
  /** the folder of pictures picked for this ad (null: the project's own uploads folder) */
  assets?: string | null;
  assets_dir?: string;
  assets_exists?: boolean;
  assets_count?: number;
  assets_library?: PictureCounts | null;
};
/** A picture of this PC's library: the same shape as a project's picture, plus what the GPT studio wrote about a
 *  drawing (subject, look, label) when there is any. */
export type LibraryAsset = Picture & { subject?: string; look?: string; label?: string };
/** This PC's picture library: `studio` on the owner's PC (the GPT asset tool's folder), `own` everywhere else
 *  (the app's folder in the workspace, filled from the Library screen). */
export type Library = { dir: string; updated: string | null; assets: LibraryAsset[]; exists: boolean; studio: boolean; own: boolean; counts: PictureCounts };

/** The brand GPT draws this PC's pictures in (Settings → Brand): kept as brand.json beside the library. */
export type Brand = { name: string; preset: string; primary: string; accent: string; hue: string; notes: string; updated?: string };
export type BrandPreset = { id: string; name: string; primary: string; accent: string };
export type BrandRoles = { deep: string[]; shadow: string[]; shade: string[]; main: string; lit: string[]; gloss: string[]; highlight: string[]; flatdeep: string; dark_end: string; light_end: string };
export type BrandWords = { hue: string; deep_word: string; dark_word: string; pale_word: string; line_word: string; pale_tint: string; streak: string };
/** `studio` = the library is the owner's GPT asset studio folder: its own files are kept aside (`house_kept`) the
 *  first time a brand is saved and come back with the house orange. */
export type BrandInfo = { managed: boolean; studio: boolean; dir: string; brand: Brand; house: boolean; presets: BrandPreset[]; roles: BrandRoles; words: BrandWords; applied: boolean; house_kept: boolean; guide: string };
export type BrandDerived = { brand: Brand; roles: BrandRoles; words: BrandWords; target_hue: number | null; hue_band: [number, number] | null };

// ---- the timeline editor: one ad edited by hand (engine/bluxtech_engine/timeline.py)

export type TLSeg = { src: string; a0: number; a1: number; v0: number | null; v1: number | null; text?: string };
/** A picture of the ad in SOURCE time, tied to the clip `seg` (an index into `segs`). */
export type TLBeat = { lib: string; side: "C" | "L" | "R"; in: number; out: number; keys: number[]; breathe: number[]; shake: number[]; bottom: number | null; size: number | null; x: number | null; mirror: boolean; seg: number; src: string };
export type TLSource = {
  key: string;
  label: string;
  duration: number | null;
  copy: boolean;
  words: Segment[];
  silences: [number, number][];
  cuts: number[];
  rms: { hop: number; db: number[] } | null;
  lines: Line[];
  hook_end: number | null;
  body_start: number | null;
  cta_start: number | null;
  busy: Busy[];
};
/** A product picture prepared as the ad shows it (trimmed to its subject): `w0` x `h0` px, at `url`. */
export type TLPicture = { id: string; file: string; url: string; w0: number | null; h0: number | null; problem: string; tagged: boolean; motion: string; keywords: PictureKeywords };
export type TLLayout = { box: number; bottom: number; side_cx: Record<string, number>; edge: number };
export type TLState = { built: boolean; ad: boolean; ad_path: string | null; raw: boolean; locked: boolean; built_at: string | null; rendered_at: string | null; warnings: string[] };
export type TimelineData = {
  id: string;
  /** a mix of mixes.json, or an idea of the Ideas screen that is not built yet */
  kind: "mix" | "proposal";
  name: string;
  file_name: string | null;
  dur: number;
  segs: TLSeg[];
  offsets: number[];
  body: number[];
  cta: number | null;
  hook_beats: boolean;
  beats: TLBeat[];
  own_beats: boolean;
  plan_file: string;
  edited_at: string | null;
  sources: Record<string, TLSource>;
  pictures: TLPicture[];
  layout: TLLayout;
  state: TLState;
};
export type TimelineSave = { segs: TLSeg[]; body: number[]; cta: number | null; hook_beats: boolean; beats: Omit<TLBeat, "src">[] };

async function req<T>(url: string, init?: RequestInit): Promise<T> {
  const r = await fetch(url, init);
  if (!r.ok) {
    let msg = `${r.status} ${r.statusText}`;
    try {
      const j = await r.json();
      if (j?.detail) msg = typeof j.detail === "string" ? j.detail : JSON.stringify(j.detail);
    } catch {
      /* not JSON */
    }
    throw new Error(msg);
  }
  return r.json();
}

const json = (method: string, body: unknown): RequestInit => ({ method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
const q = (s: string) => encodeURIComponent(s);

export const api = {
  app: () => req<AppInfo>("/api/app"),
  license: () => req<LicenseState>("/api/license"),
  postLicense: (p: LicensePayload) => req<LicenseState>("/api/license", json("POST", p)),
  deleteLicense: () => req<LicenseState>("/api/license", { method: "DELETE" }),
  settings: () => req<Settings>("/api/settings"),
  /** `runner: null` = automatic (the Claude Code sign-in when there is one, else the API key). */
  saveSettings: (patch: Partial<Omit<Settings, "has_api_key" | "api_key_source" | "runner_choice" | "runner">> & { runner?: "cli" | "sdk" | null }) => req<Settings>("/api/settings", json("PUT", patch)),
  setApiKey: (key: string) => req<Settings>("/api/settings/apikey", json("POST", { key })),
  /** Claude Code's own sign-in window (Anthropic's flow); the app never sees the credentials. */
  claudeLogin: () => req<{ opened: boolean; own_install: boolean }>("/api/claude/login", { method: "POST" }),
  claudeStatus: () => req<ClaudeAuth>("/api/claude/status?fresh=1"),
  /** The account's sign-in session, kept by the engine so it outlives the app's restarts (see auth.ts). */
  authSession: () => req<{ value: string | null }>("/api/auth/session").then((r) => r.value),
  saveAuthSession: (value: string | null) => req<{ ok: boolean }>("/api/auth/session", json("PUT", { value })),
  environment: () => req<EnvCheck>("/api/environment"),
  setup: () => req<{ jobs: Job[] }>("/api/environment/setup", { method: "POST" }),
  folder: (path: string) => req<Folder>(`/api/folder?path=${q(path)}`),
  reveal: (path: string) => req<{ ok: boolean }>("/api/reveal", json("POST", { path })),

  products: () => req<ProductCard[]>("/api/products"),
  createProduct: (spec: NewProduct) => req<{ slug: string; jobs: Job[] }>("/api/products", json("POST", spec)),
  product: (slug: string) => req<ProductDetail>(`/api/products/${slug}`),
  source: (slug: string, key: string) => req<SourceData>(`/api/products/${slug}/sources/${key}`),
  analysis: (slug: string) => req<Analysis | null>(`/api/products/${slug}/analysis`),
  saveAnalysis: (slug: string, a: Analysis) => req<Analysis>(`/api/products/${slug}/analysis`, json("PUT", a)),
  run: (slug: string, step: string, opts: { keys?: string[]; force?: boolean } = {}) =>
    req<{ jobs: Job[]; note?: string }>(`/api/products/${slug}/run`, json("POST", { step, ...opts })),
  amend: (slug: string, feedback: string) => req<{ jobs: Job[] }>(`/api/products/${slug}/amend`, json("POST", { feedback })),
  proposals: (slug: string) => req<ProposalList>(`/api/products/${slug}/proposals`),
  propose: (slug: string, count: number, note: string) => req<{ jobs: Job[] }>(`/api/products/${slug}/propose`, json("POST", { count, note })),
  patchProposal: (slug: string, id: string, patch: Record<string, unknown>) => req<Proposal>(`/api/products/${slug}/proposals/${id}`, json("PATCH", patch)),
  /** draw_missing: GPT may draw the ideas no picture shows (up to the GPT cap); otherwise they are only listed.
   *  force: plan the assets of every picked mix again; otherwise only the mixes with no beats yet are planned. */
  build: (slug: string, ids: string[], render: boolean, draw_missing = false, force = false) =>
    req<{ mixes: string[]; jobs: Job[] }>(`/api/products/${slug}/build`, json("POST", { ids, render, draw_missing, force })),
  pictures: (slug: string) => req<ProductPictures>(`/api/products/${slug}/pictures`),
  /** More pictures (prepared and indexed by a job), asset_bottom, or `reindex` after files were dropped into the folder. */
  addPictures: (slug: string, body: { files?: NewPicture[]; asset_bottom?: number | null; clear_asset_bottom?: boolean; reindex?: boolean }) =>
    req<{ added: number; pictures: ProductPictures; jobs: Job[] }>(`/api/products/${slug}/pictures`, json("POST", body)),
  /** Take one of the product's own pictures out of its folder and library. */
  removePicture: (slug: string, id: string) => req<ProductPictures>(`/api/products/${slug}/pictures/${encodeURIComponent(id)}`, { method: "DELETE" }),
  render: (slug: string, ids: string[], replace = false) => req<{ jobs: Job[] }>(`/api/products/${slug}/render`, json("POST", { ids, replace })),
  fix: (slug: string, id: string, note = "") => req<{ jobs: Job[] }>(`/api/products/${slug}/fix`, json("POST", { id, note })),
  revise: (slug: string, id: string, feedback: string) => req<{ jobs: Job[] }>(`/api/products/${slug}/revise`, json("POST", { id, feedback })),
  results: (slug: string) => req<Results>(`/api/products/${slug}/results`),
  /** The timeline editor: one ad's clips and pictures, with everything the editor shows. */
  timeline: (slug: string, mid: string) => req<TimelineData>(`/api/products/${slug}/mixes/${q(mid)}/timeline`),
  saveTimeline: (slug: string, mid: string, body: TimelineSave) => req<TimelineData>(`/api/products/${slug}/mixes/${q(mid)}/timeline`, json("PUT", body)),
  /** The pictures of this ad follow the plan again (the clips stay). */
  resetTimelinePictures: (slug: string, mid: string) => req<TimelineData>(`/api/products/${slug}/mixes/${q(mid)}/timeline`, { method: "DELETE" }),
  /** Build + check (+ render under the same file name) from what is on disk: no Claude. */
  rebuild: (slug: string, mid: string, render = true) => req<{ jobs: Job[] }>(`/api/products/${slug}/mixes/${q(mid)}/rebuild`, json("POST", { render })),

  freshList: () => req<FreshProject[]>("/api/fresh"),
  freshCreate: (body: { footage: string; name?: string; out_dir?: string; whisper_prompt?: string; slug?: string; assets?: string }) =>
    req<{ slug: string; fresh: FreshProject; jobs: Job[] }>("/api/fresh", json("POST", body)),
  fresh: (slug: string) => req<FreshProject>(`/api/fresh/${slug}`),
  freshMarks: (slug: string, m: FreshMarks) => req<FreshProject>(`/api/fresh/${slug}/marks`, json("PUT", m)),
  /** The ad's pictures folder; null = the project's own uploads folder. */
  freshAssets: (slug: string, path: string | null) => req<FreshProject>(`/api/fresh/${slug}/assets`, json("PUT", { path })),
  freshRun: (slug: string, draw_missing = false) => req<{ jobs: Job[] }>(`/api/fresh/${slug}/run`, json("POST", { draw_missing })),
  freshCutout: (slug: string) => req<{ jobs: Job[] }>(`/api/fresh/${slug}/cutout`, { method: "POST" }),
  freshDarija: (slug: string) => req<{ jobs: Job[] }>(`/api/fresh/${slug}/darija`, { method: "POST" }),

  library: () => req<Library>("/api/library"),
  /** Pictures for this PC's library (prepared and indexed by a job), or `reindex` alone to index the folder again. */
  addLibraryPictures: (body: { files?: NewPicture[]; reindex?: boolean }) => req<{ added: number; library: Library; jobs: Job[] }>("/api/library/pictures", json("POST", body)),
  removeLibraryPicture: (id: string) => req<Library>(`/api/library/${q(id)}`, { method: "DELETE" }),
  librarySearch: (text: string) => req<{ q: string; output: string }>(`/api/library/search?q=${q(text)}`),
  gptStatus: () => req<Record<string, any>>("/api/library/gpt-status"),

  brand: () => req<BrandInfo>("/api/brand"),
  /** The palette for colours the user is still picking (nothing saved). */
  deriveBrand: (primary: string, accent?: string | null) => req<BrandDerived>(`/api/brand/derive?primary=${q(primary)}${accent ? `&accent=${q(accent)}` : ""}`),
  saveBrand: (b: { name: string; preset: string; primary: string; accent?: string | null; hue?: string | null; notes: string }) => req<BrandInfo>("/api/brand", json("PUT", b)),

  jobs: (slug?: string) => req<Job[]>(`/api/jobs${slug ? `?slug=${slug}` : ""}`),
  cancel: (id: number) => req<Job>(`/api/jobs/${id}/cancel`, { method: "POST" }),
};

export const thumbUrl = (path: string, w = 96) => `/media/thumb?path=${q(path)}&w=${w}`;
/** A reference picture re-coloured in these colours (the Brand settings' preview). */
export const brandPreviewUrl = (primary: string, accent: string | null | undefined, look: "flat" | "glossy", size = 360) =>
  `/media/brand/preview?primary=${q(primary)}${accent ? `&accent=${q(accent)}` : ""}&look=${look}&size=${size}`;
/** A picture of the product's own asset folder (its file name), or, before it has one, a GPT studio picture (its id). */
export const pictureUrl = (slug: string, pics: Pick<ProductPictures, "own_library">, p: Pick<Picture, "id" | "file">) =>
  pics.own_library ? `/media/${slug}/img/${q(basename(p.file))}` : `/media/library/${q(p.id)}`;

export const FPS = 30;
export const snap = (t: number) => Math.round(Math.round(t * FPS) / FPS * 10000) / 10000;
export const frameOf = (t: number) => Math.round(t * FPS);
export const fmt = (t: number | null | undefined, d = 2) => (t == null ? "–" : t.toFixed(d));
export function clock(s: number) {
  s = Math.max(0, Math.round(s));
  const m = Math.floor(s / 60);
  return m ? `${m} min ${String(s % 60).padStart(2, "0")} s` : `${s} s`;
}
export const basename = (p: string | null | undefined) => (p ?? "").split(/[\\/]/).pop() ?? "";
export const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));
