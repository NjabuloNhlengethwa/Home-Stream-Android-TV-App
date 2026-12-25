/* ============================================================
   Home Stream — VidSrc-powered Android TV / Mobile Shell
   Plain JS. Liquid glassmorphism, live metadata hydration,
   full VidSrc API integration & 2D spatial D-pad navigation.
   ============================================================ */

const DEFAULT_VIDS = 'https://vidsrc.sh';
const CACHE_PREFIX = 'hs_cache_';
const INFO_TTL = 24 * 60 * 60 * 1000;   // 24h for posters/ratings/title metadata
const FEED_TTL = 5 * 60 * 1000;         // 5m matching VidSrc cache window

const ACCENTS = [
  '#22d3ee', // Cyan
  '#60a5fa', // Sky Blue
  '#a78bfa', // Violet
  '#f472b6', // Rose
  '#fb7185', // Coral
  '#fbbf24', // Amber
  '#34d399', // Emerald
  '#e2e8f0', // Ice White
];

const PLAY_SVG = `<svg viewBox="0 0 24 24" fill="currentColor" width="18" height="18"><path d="M8 5.14v13.72a1 1 0 0 0 1.52.85l10.97-6.86a1 1 0 0 0 0-1.7L9.52 4.29A1 1 0 0 0 8 5.14Z"/></svg>`;
const CHEV_SVG = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" width="16" height="16" stroke-linecap="round" stroke-linejoin="round"><path d="m9 18 6-6-6-6"/></svg>`;

/* ---------- State ---------- */
const state = {
  view: 'home',
  prevView: 'home',
  lastFocused: null,
  accent: localStorage.getItem('hs_accent') || '#22d3ee',
  glass: clampNum(parseInt(localStorage.getItem('hs_glass') ?? '70', 10), 0, 100, 70),
  opts: {
    autoplay: (localStorage.getItem('hs_autoplay') ?? '1') === '1',
    autonext: (localStorage.getItem('hs_autonext') ?? '1') === '1',
    subLang: localStorage.getItem('hs_sublang') || '',
    domain: localStorage.getItem('hs_domain') || '',
  },
  heroItems: [],
  heroIdx: 0,
  heroTimer: null,
  moviePages: { source: 'latest', loaded: 0, total: null, items: [], loading: false, filter: 'all', ids: [], idsLoaded: false, idsShown: 0 },
  tvPages: { source: 'latest', loaded: 0, total: null, items: [], loading: false, ids: [], idsLoaded: false, idsShown: 0 },
  latest: { kind: 'movies', page: 0, total: null, items: [], loading: false },
  searchItems: [],
  searchMoviesPage: 0,
  searchMoviesTotal: null,
  searchTvPage: 0,
  searchTvTotal: null,
  searchIndexing: false,
  searchLoaded: false,
  searchFilter: 'all',
  searchShown: 120,
  searchMatches: [],
  progress: loadJSON('hs_progress', {}),
};

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => Array.from(document.querySelectorAll(sel));

/* ---------- Helpers ---------- */
function clampNum(n, min, max, fallback) {
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

function loadJSON(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));
}

function safeUrl(u) {
  if (!u || typeof u !== 'string') return '';
  if (/^https?:\/\//i.test(u)) return u;
  return '';
}

function getBaseDomain() {
  const d = (state.opts.domain || '').trim().replace(/\/+$/, '');
  if (d && /^https?:\/\//i.test(d)) return d;
  return DEFAULT_VIDS;
}

const API_LATEST = (kind, page) => `${DEFAULT_VIDS}/${kind}/latest/page-${page}.json`;
const API_IDS = (file) => `${DEFAULT_VIDS}/ids/${file}`;
const API_INFO_MOVIE = (id) => `${DEFAULT_VIDS}/info/movie/${encodeURIComponent(id)}.json`;
const API_INFO_TV = (id) => `${DEFAULT_VIDS}/info/tv/${encodeURIComponent(id)}.json`;
const API_INFO_EP = (id, s, e) => `${DEFAULT_VIDS}/info/tv/${encodeURIComponent(id)}/${s}/${e}.json`;

function buildEmbedUrl(kind, id, season, episode, startAt) {
  const base = getBaseDomain();
  let url;
  if (kind === 'movie') {
    url = `${base}/embed/movie/${encodeURIComponent(id)}`;
  } else if (season != null && episode != null) {
    url = `${base}/embed/tv/${encodeURIComponent(id)}/${season}/${episode}`;
  } else {
    url = `${base}/embed/tv/${encodeURIComponent(id)}`;
  }
  const params = new URLSearchParams();
  if (state.opts.autoplay) params.set('autoplay', '1');
  if (kind !== 'movie' && state.opts.autonext) params.set('autonext', '1');
  if (state.opts.subLang.trim()) params.set('ds_lang', state.opts.subLang.trim());
  if (startAt && startAt > 5) params.set('startAt', String(Math.floor(startAt)));
  const qs = params.toString();
  return qs ? `${url}?${qs}` : url;
}

/* Parse VidSrc feed titles like "Iron Man 3 2013" into { title, year } */
function splitTitleYear(raw, existingYear) {
  const clean = String(raw || '').trim();
  if (!clean) return { title: 'Untitled', year: existingYear || '' };
  if (existingYear) {
    const suffix = new RegExp(`\\s*\\(?${existingYear}\\)?$`);
    return { title: clean.replace(suffix, '').trim() || clean, year: String(existingYear) };
  }
  const m = clean.match(/^(.*?)\s+\(?((?:19|20)\d{2})\)?$/);
  if (m && m[1].trim().length >= 2) {
    return { title: m[1].trim(), year: m[2] };
  }
  return { title: clean, year: '' };
}

function getMonogram(title) {
  const words = String(title || 'HS').trim().split(/\s+/).filter(Boolean);
  if (!words.length) return 'HS';
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return (words[0][0] + words[1][0]).toUpperCase();
}

function hashHue(str) {
  let h = 0;
  const s = String(str || '');
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return h % 360;
}

function formatDuration(sec) {
  sec = Math.max(0, Math.floor(sec || 0));
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m`;
  return `${sec}s`;
}

function getItemId(item) {
  return item.imdb_id || item.tmdb_id || item.id || null;
}

function getItemKind(item) {
  if (item.kind === 'episode' || item.season != null && item.show_title) return 'episode';
  if (item.kind === 'movie') return 'movie';
  if (item.kind === 'tv' || item.kind === 'tvshow') return 'tv';
  if (item.embed_url && String(item.embed_url).includes('/movie')) return 'movie';
  return 'tv';
}

/* ---------- Theme (Live Glassmorphism Engine) ---------- */
function applyTheme() {
  const t = state.glass / 100; // 0 = solid dark, 1 = liquid frosted glass
  const root = document.documentElement.style;

  // Interpolate smoothly from crisp solid obsidian (0) to airy frosted crystal glass (1)
  let bgAlpha, bgStrongAlpha, bgSubtleAlpha, rgb, borderAlpha, hiAlpha, blur, sat;
  if (t <= 0.7) {
    const k = t / 0.7;
    rgb = '15, 21, 33';
    bgAlpha = 0.98 - k * 0.42;       // 0.98 → 0.56
    bgStrongAlpha = 0.99 - k * 0.31; // 0.99 → 0.68
    bgSubtleAlpha = 0.92 - k * 0.54; // 0.92 → 0.38
    borderAlpha = 0.07 + k * 0.05;   // 0.07 → 0.12
    hiAlpha = 0.04 + k * 0.10;       // 0.04 → 0.14
    blur = Math.round(k * 22);       // 0 → 22px
    sat = Math.round(100 + k * 65);  // 100 → 165%
  } else {
    const k = (t - 0.7) / 0.3;
    // Shift gently toward luminous crystal tint near 100
    const r = Math.round(15 + k * 175);
    const g = Math.round(21 + k * 185);
    const b = Math.round(33 + k * 195);
    rgb = `${r}, ${g}, ${b}`;
    bgAlpha = 0.56 - k * 0.43;       // 0.56 → 0.13
    bgStrongAlpha = 0.68 - k * 0.49; // 0.68 → 0.19
    bgSubtleAlpha = 0.38 - k * 0.29; // 0.38 → 0.09
    borderAlpha = 0.12 + k * 0.09;   // 0.12 → 0.21
    hiAlpha = 0.14 + k * 0.12;       // 0.14 → 0.26
    blur = Math.round(22 + k * 14);  // 22 → 36px
    sat = Math.round(165 + k * 45);  // 165 → 210%
  }

  root.setProperty('--accent', state.accent);
  root.setProperty('--glass-level', t.toFixed(2));
  root.setProperty('--glass-bg', `rgba(${rgb}, ${bgAlpha.toFixed(3)})`);
  root.setProperty('--glass-bg-strong', `rgba(${rgb}, ${bgStrongAlpha.toFixed(3)})`);
  root.setProperty('--glass-bg-subtle', `rgba(${rgb}, ${bgSubtleAlpha.toFixed(3)})`);
  root.setProperty('--glass-border', `rgba(255, 255, 255, ${borderAlpha.toFixed(3)})`);
  root.setProperty('--glass-highlight', `rgba(255, 255, 255, ${hiAlpha.toFixed(3)})`);
  root.setProperty('--glass-blur', `${blur}px`);
  root.setProperty('--glass-sat', `${sat}%`);

  localStorage.setItem('hs_accent', state.accent);
  localStorage.setItem('hs_glass', String(state.glass));

  // Update live preview chips if mounted
  const gc = $('#preview-glass-chip');
  const bc = $('#preview-blur-chip');
  const ac = $('#preview-accent-chip');
  if (gc) gc.textContent = `Frost ${state.glass}%`;
  if (bc) bc.textContent = `Blur ${blur}px`;
  if (ac) ac.textContent = state.accent.toUpperCase();
}

function saveOpts() {
  localStorage.setItem('hs_autoplay', state.opts.autoplay ? '1' : '0');
  localStorage.setItem('hs_autonext', state.opts.autonext ? '1' : '0');
  localStorage.setItem('hs_sublang', state.opts.subLang);
  localStorage.setItem('hs_domain', state.opts.domain);
}

/* ---------- Fetch & Cache ---------- */
const memCache = new Map();
const inFlight = new Map();

function readCache(url) {
  if (memCache.has(url)) return memCache.get(url);
  try {
    const raw = localStorage.getItem(CACHE_PREFIX + url);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    memCache.set(url, parsed);
    return parsed;
  } catch {
    return null;
  }
}

function writeCache(url, value) {
  const entry = { t: Date.now(), v: value };
  memCache.set(url, entry);
  try {
    localStorage.setItem(CACHE_PREFIX + url, JSON.stringify(entry));
  } catch {
    // Storage quota hit — prune oldest cache entries once
    pruneCache();
    try { localStorage.setItem(CACHE_PREFIX + url, JSON.stringify(entry)); } catch {}
  }
}

function pruneCache() {
  const keys = [];
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    if (k && k.startsWith(CACHE_PREFIX)) keys.push(k);
  }
  keys.slice(0, Math.ceil(keys.length / 2)).forEach((k) => localStorage.removeItem(k));
}

function clearAllCache() {
  memCache.clear();
  const keys = [];
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    if (k && k.startsWith(CACHE_PREFIX)) keys.push(k);
  }
  keys.forEach((k) => localStorage.removeItem(k));
  infoCache.clear();
  toast('Metadata cache refreshed');
}

async function fetchJSON(url, ttl = FEED_TTL) {
  const now = Date.now();
  const cached = readCache(url);
  if (cached && now - cached.t < ttl) return cached.v;
  if (inFlight.has(url)) return inFlight.get(url);

  const p = (async () => {
    try {
      const r = await fetch(url);
      if (!r.ok) {
        if (cached) return cached.v;
        throw new Error(r.status === 404 ? 'Not available' : `HTTP ${r.status}`);
      }
      const v = await r.json();
      writeCache(url, v);
      return v;
    } finally {
      inFlight.delete(url);
    }
  })();

  inFlight.set(url, p);
  return p;
}

/* ---------- Concurrency-Limited Info / Poster Hydrator ---------- */
const infoCache = new Map();
const hydrateQueue = [];
let hydrateActive = 0;
const HYDRATE_CONCURRENCY = 5;

function infoUrlFor(kind, id) {
  return kind === 'movie' ? API_INFO_MOVIE(id) : API_INFO_TV(id);
}

function getCachedInfo(kind, id) {
  if (!id) return null;
  const k = `${kind}:${id}`;
  if (infoCache.has(k)) return infoCache.get(k);
  const url = infoUrlFor(kind === 'episode' ? 'tv' : kind, id);
  const c = readCache(url);
  if (c && c.v && c.v.status_code === 200) {
    infoCache.set(k, c.v);
    return c.v;
  }
  return null;
}

function enqueueHydrate(kind, id, cb) {
  if (!id) return;
  const normKind = kind === 'movie' ? 'movie' : 'tv';
  const k = `${normKind}:${id}`;
  if (infoCache.has(k)) {
    const val = infoCache.get(k);
    if (val) cb(val);
    return;
  }
  hydrateQueue.push({ normKind, id, k, cb });
  pumpHydrate();
}

function pumpHydrate() {
  while (hydrateActive < HYDRATE_CONCURRENCY && hydrateQueue.length) {
    const job = hydrateQueue.shift();
    if (infoCache.has(job.k)) {
      const val = infoCache.get(job.k);
      if (val) job.cb(val);
      continue;
    }
    hydrateActive++;
    fetchJSON(infoUrlFor(job.normKind, job.id), INFO_TTL)
      .then((info) => {
        if (info && info.status_code === 200) {
          infoCache.set(job.k, info);
          job.cb(info);
        } else {
          infoCache.set(job.k, null);
        }
      })
      .catch(() => {
        infoCache.set(job.k, null);
      })
      .finally(() => {
        hydrateActive--;
        pumpHydrate();
      });
  }
}

/* Lazy IntersectionObserver so only visible cards hit /info/*.json */
let posterIO = null;
function observeHydrate(el, item, onInfo) {
  const id = getItemId(item);
  const kind = getItemKind(item);
  if (!id) return;

  // Immediate cache hit — paint right away without waiting for observer
  const cached = getCachedInfo(kind === 'episode' ? 'tv' : kind, id);
  if (cached) {
    onInfo(cached);
    return;
  }

  if (!posterIO) {
    posterIO = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        if (!entry.isIntersecting) return;
        const node = entry.target;
        posterIO.unobserve(node);
        const fn = node._hydrateFn;
        if (fn) {
          node._hydrateFn = null;
          fn();
        }
      });
    }, { rootMargin: '280px' });
  }

  el._hydrateFn = () => enqueueHydrate(kind, id, onInfo);
  posterIO.observe(el);
}

/* ---------- Progress Helpers ---------- */
function saveProgress(rec) {
  if (!rec.id) return;
  state.progress[rec.id] = rec;
  localStorage.setItem('hs_progress', JSON.stringify(state.progress));
}

function getProgress(id) {
  return id ? state.progress[id] || null : null;
}

function clearProgress() {
  state.progress = {};
  localStorage.removeItem('hs_progress');
  toast('Continue Watching cleared');
  if (state.view === 'home') renderHome();
  if (state.view === 'settings') renderSettings();
}

/* ---------- Toast ---------- */
let toastTimer;
function toast(msg) {
  const el = $('#toast');
  if (!el) return;
  el.textContent = msg;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, 2400);
}

/* ---------- Navigation ---------- */
function showView(name) {
  if (state.view !== name && state.view !== 'player') {
    state.prevView = state.view;
  }
  state.view = name;
  $$('.view').forEach((v) => v.classList.remove('active'));
  const el = $('#view-' + name);
  if (el) el.classList.add('active');
  $$('.rail-item').forEach((r) => r.classList.toggle('active', r.dataset.view === name));

  if (name === 'home') renderHome();
  if (name === 'movies') renderBrowse('movies');
  if (name === 'tv') renderBrowse('tv');
  if (name === 'latest') renderLatest();
  if (name === 'search') renderSearch();
  if (name === 'settings') renderSettings();

  if (name !== 'home' && state.heroTimer) {
    clearInterval(state.heroTimer);
    state.heroTimer = null;
  }
  if (name === 'home') startHeroRotation();
}

/* ---------- HOME ---------- */
let homeLoadedOnce = false;
async function renderHome() {
  const rowsEl = $('#rows');
  if (!homeLoadedOnce) {
    rowsEl.innerHTML = `<div class="skel-row">${'<div class="skeleton skel-card"></div>'.repeat(8)}</div>`;
  }

  try {
    const [movies, tvshows, eps] = await Promise.all([
      fetchJSON(API_LATEST('movies', 1)),
      fetchJSON(API_LATEST('tvshows', 1)),
      fetchJSON(API_LATEST('episodes', 1)).catch(() => ({ result: [] })),
    ]);

    const moviesList = (movies.result || []).map((x) => ({ ...x, kind: 'movie' }));
    const tvList = (tvshows.result || []).map((x) => ({ ...x, kind: 'tv' }));
    const epList = (eps.result || []).map((x) => ({ ...x, kind: 'episode' }));

    // Featured hero slides (hydrate all 5 posters immediately for snappy showcase)
    state.heroItems = moviesList.slice(0, 5);
    state.heroIdx = 0;
    renderHero();
    startHeroRotation();
    state.heroItems.forEach((m) => {
      const id = getItemId(m);
      if (id) {
        enqueueHydrate('movie', id, (info) => {
          Object.assign(m, {
            poster: info.poster || m.poster,
            imdb_rating: info.imdb_rating || m.imdb_rating,
            year: info.year || m.year,
            cleanTitle: info.title || m.cleanTitle,
            quality: info.quality || m.quality,
          });
          if (state.heroItems[state.heroIdx % state.heroItems.length] === m) {
            renderHero();
          }
        });
      }
    });

    // Continue Watching (show all saved items)
    const cw = Object.values(state.progress)
      .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
    const cwCards = cw.map((p) => ({
      kind: p.kind === 'tv' || p.kind === 'episode' ? 'episode' : 'movie',
      imdb_id: p.id,
      tmdb_id: p.tmdb,
      title: p.title,
      season: p.season,
      episode: p.episode,
      progress: p.progress,
      duration: p.duration,
      poster: p.poster,
      quality: p.quality,
      completed: p.completed,
    }));

    rowsEl.innerHTML = '';
    if (cwCards.length) {
      rowsEl.appendChild(buildRow('Continue Watching', `${cwCards.length} saved`, cwCards, {
        onCard: (item) => openProgress(item),
        progressMode: true,
      }));
    }
    rowsEl.appendChild(buildRow(
      'Latest Movies',
      movies.pages ? `${(movies.pages * 50).toLocaleString()}+ available` : 'Freshly added movies',
      moviesList,
      { seeAll: () => showView('movies') }
    ));
    rowsEl.appendChild(buildRow(
      'Latest TV Shows',
      tvshows.pages ? `${(tvshows.pages * 50).toLocaleString()}+ available` : 'New & updated series',
      tvList,
      { seeAll: () => showView('tv') }
    ));
    if (epList.length) {
      rowsEl.appendChild(buildRow(
        'New Episodes',
        eps.pages ? `${(eps.pages * 50).toLocaleString()}+ available` : 'Just dropped',
        epList,
        {
          onCard: (item) => openEpisode(item),
          seeAll: () => {
            state.latest = { kind: 'episodes', page: 0, total: null, items: [], loading: false };
            $('#latest-feed').innerHTML = '';
            showView('latest');
          },
        }
      ));
    }
    homeLoadedOnce = true;
  } catch (e) {
    rowsEl.innerHTML = `
      <div class="empty glass-panel">
        <p class="empty-title">Couldn’t load catalogue</p>
        <p class="empty-sub">${escapeHtml(e.message)}</p>
      </div>`;
  }
}

/* ---------- HERO ---------- */
function renderHero() {
  const items = state.heroItems;
  if (!items.length) return;
  const idx = ((state.heroIdx % items.length) + items.length) % items.length;
  const cur = items[idx];

  const parsed = splitTitleYear(cur.cleanTitle || cur.title, cur.year);
  $('#hero-title').textContent = parsed.title;

  const qEl = $('#hero-quality');
  if (cur.quality) {
    qEl.textContent = cur.quality;
    qEl.hidden = false;
  } else {
    qEl.hidden = true;
  }

  const rEl = $('#hero-rating');
  if (cur.imdb_rating) {
    rEl.textContent = `★ ${Number(cur.imdb_rating).toFixed(1)}`;
    rEl.hidden = false;
  } else {
    rEl.hidden = true;
  }

  const metaParts = [];
  if (parsed.year) metaParts.push(`<span>${escapeHtml(parsed.year)}</span>`);
  if (cur.time_added) metaParts.push(`<span>Added ${escapeHtml(cur.time_added.split(' ')[0])}</span>`);
  if (cur.imdb_id) metaParts.push(`<span>${escapeHtml(cur.imdb_id)}</span>`);
  $('#hero-meta').innerHTML = metaParts.join('<span class="dot"></span>');

  const poster = safeUrl(cur.poster);
  const bd = $('#hero-backdrop');
  const wash = $('#ambient-hero-wash');
  const img = $('#hero-poster');
  const frame = img.closest('.hero-poster-frame');
  const fb = $('#hero-poster-fallback');

  fb.textContent = getMonogram(parsed.title);

  if (poster) {
    bd.style.backgroundImage = `url("${poster}")`;
    if (wash) wash.style.backgroundImage = `url("${poster}")`;
    if (img.getAttribute('src') !== poster) {
      img.classList.remove('loaded');
      frame.classList.remove('has-poster');
      img.onload = () => {
        img.classList.add('loaded');
        frame.classList.add('has-poster');
      };
      img.onerror = () => {
        img.classList.remove('loaded');
        frame.classList.remove('has-poster');
      };
      img.src = poster;
    } else if (img.complete && img.naturalWidth > 0) {
      img.classList.add('loaded');
      frame.classList.add('has-poster');
    }
  } else {
    bd.style.backgroundImage = 'none';
    if (wash) wash.style.backgroundImage = 'none';
    img.removeAttribute('src');
    img.classList.remove('loaded');
    frame.classList.remove('has-poster');
  }

  const dots = $('#hero-dots');
  dots.innerHTML = items.map((_, i) =>
    `<button data-i="${i}" class="${i === idx ? 'on' : ''}" aria-label="Featured ${i + 1}"></button>`
  ).join('');
  dots.querySelectorAll('button').forEach((b) => {
    b.onclick = () => {
      state.heroIdx = parseInt(b.dataset.i, 10);
      renderHero();
      startHeroRotation();
    };
  });

  $('#hero-play').onclick = () => openMovie(cur);
  $('#hero-info').onclick = () => openDetails(cur);
  $('#hero-prev').onclick = () => {
    state.heroIdx = (idx - 1 + items.length) % items.length;
    renderHero();
    startHeroRotation();
  };
  $('#hero-next').onclick = () => {
    state.heroIdx = (idx + 1) % items.length;
    renderHero();
    startHeroRotation();
  };
}

function startHeroRotation() {
  if (state.heroTimer) clearInterval(state.heroTimer);
  state.heroTimer = setInterval(() => {
    if (state.view !== 'home' || state.heroItems.length < 2) return;
    if (!$('#modal').hidden || !$('#id-modal').hidden) return;
    state.heroIdx = (state.heroIdx + 1) % state.heroItems.length;
    renderHero();
  }, 8500);
}

/* ---------- ROW & CARD BUILDERS ---------- */
function buildRow(title, sub, items, opts = {}) {
  const sec = document.createElement('section');
  sec.className = 'row-section';
  sec.innerHTML = `
    <div class="row-head">
      <div class="row-title-wrap">
        <div class="row-title">${escapeHtml(title)}</div>
        ${sub ? `<div class="row-sub">${escapeHtml(sub)}</div>` : ''}
      </div>
      ${opts.seeAll ? `<button class="row-more-btn" tabindex="0">See all ${CHEV_SVG}</button>` : ''}
    </div>
    <div class="row-scroll"></div>
  `;
  if (opts.seeAll) {
    sec.querySelector('.row-more-btn').onclick = opts.seeAll;
  }
  const scroll = sec.querySelector('.row-scroll');
  const frag = document.createDocumentFragment();
  items.forEach((item, i) => frag.appendChild(buildCard(item, opts, i)));
  scroll.appendChild(frag);
  return sec;
}

function applyCardPoster(el, posterUrl) {
  const url = safeUrl(posterUrl);
  if (!url) return;
  const art = el.querySelector('.card-art');
  if (!art) return;
  let img = art.querySelector('.card-poster');
  if (!img) {
    img = document.createElement('img');
    img.className = 'card-poster';
    img.alt = '';
    img.loading = 'lazy';
    img.decoding = 'async';
    const fb = art.querySelector('.card-fallback');
    art.insertBefore(img, fb ? fb.nextSibling : art.firstChild);
  }
  if (img.getAttribute('src') === url) return;
  img.onload = () => img.classList.add('loaded');
  img.onerror = () => img.remove();
  img.src = url;
}

function buildCard(item, opts = {}) {
  const el = document.createElement('div');
  el.className = 'card';
  el.tabIndex = 0;

  const rawTitle = item.title || item.show_title || 'Untitled';
  const parsed = splitTitleYear(rawTitle, item.year);
  const title = parsed.title;
  const year = parsed.year || (item.time_added ? item.time_added.split(' ')[0].slice(0, 4) : '');
  const quality = item.quality || '';
  const rating = item.imdb_rating;
  const kind = getItemKind(item);
  const watched = kind === 'movie' && getProgress(getItemId(item))?.completed;
  const prog = opts.progressMode ? item.progress : null;
  const dur = opts.progressMode ? item.duration : null;
  const hue = hashHue(title);

  el.style.setProperty('--card-hue', String(hue));

  const pct = prog && dur > 0 ? Math.min(100, Math.max(4, (prog / dur) * 100)) : 0;
  const epLabel = item.season != null && item.episode != null ? `S${item.season} E${item.episode}` : '';

  el.innerHTML = `
    <div class="card-art">
      <div class="card-fallback">
        <div class="card-fallback-mark">${escapeHtml(getMonogram(title))}</div>
        <div class="card-fallback-title">${escapeHtml(title)}</div>
      </div>
      <div class="card-play-overlay">
        <div class="card-play-btn">${PLAY_SVG}</div>
      </div>
      ${quality ? `<div class="card-badge">${escapeHtml(quality)}</div>` : ''}
      ${watched ? `<div class="card-watched" title="Watched">✓</div>` : rating ? `<div class="card-rating">★ ${Number(rating).toFixed(1)}</div>` : ''}
      ${epLabel ? `<div class="card-ep-tag">${escapeHtml(epLabel)}</div>` : ''}
      ${pct > 0 ? `<div class="card-progress"><i style="width:${pct.toFixed(1)}%"></i></div>` : ''}
    </div>
    <div class="card-body">
      <div class="card-title">${escapeHtml(title)}</div>
      <div class="card-meta">
        <span class="card-year">${escapeHtml(year || (kind === 'tv' ? 'Series' : kind === 'episode' ? 'Episode' : ''))}</span>
        ${opts.progressMode && prog > 0 ? `<span>· ${formatDuration(prog)}</span>` : ''}
      </div>
    </div>
  `;

  if (item.poster) {
    applyCardPoster(el, item.poster);
  }

  // Lazy-hydrate poster, rating, year & quality from VidSrc /info/*.json
  observeHydrate(el, item, (info) => {
    if (info.poster) {
      item.poster = info.poster;
      applyCardPoster(el, info.poster);
    }
    if (info.imdb_rating && !watched) {
      item.imdb_rating = info.imdb_rating;
      const art = el.querySelector('.card-art');
      if (art && !art.querySelector('.card-rating') && !art.querySelector('.card-watched')) {
        const b = document.createElement('div');
        b.className = 'card-rating';
        b.textContent = `★ ${Number(info.imdb_rating).toFixed(1)}`;
        art.appendChild(b);
      }
    }
    if (info.quality && !quality) {
      item.quality = info.quality;
      const art = el.querySelector('.card-art');
      if (art && !art.querySelector('.card-badge')) {
        const q = document.createElement('div');
        q.className = 'card-badge';
        q.textContent = info.quality;
        art.appendChild(q);
      }
    }
    if (info.year) {
      item.year = info.year;
      const y = el.querySelector('.card-year');
      if (y) y.textContent = String(info.year);
    }
    if (info.title && kind !== 'episode' && !opts.progressMode) {
      item.cleanTitle = info.title;
      const t = el.querySelector('.card-title');
      if (t) t.textContent = info.title;
    }
  });

  el.onclick = () => {
    if (opts.onCard) return opts.onCard(item);
    if (kind === 'movie') openDetails(item);
    else if (kind === 'episode') openEpisode(item);
    else openDetails(item);
  };
  el.onkeydown = (e) => {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); el.click(); }
  };
  return el;
}

/* ---------- Bulletproof Infinite Loader (IO + scroll fallback + Load More button) ---------- */
function attachInfiniteLoader(viewEl, sentinel, moreBtn, canLoad, onLoad) {
  if (sentinel._io) sentinel._io.disconnect();
  if (viewEl._scrollHandler) {
    viewEl.removeEventListener('scroll', viewEl._scrollHandler);
    viewEl._scrollHandler = null;
  }

  const updateBtn = () => {
    if (moreBtn) moreBtn.hidden = !canLoad();
  };

  const trigger = async () => {
    if (!canLoad()) {
      updateBtn();
      return;
    }
    await onLoad();
    updateBtn();
    // Keep auto-filling if the content still doesn't fill the screen (important on 1080p/4K TV!)
    if (canLoad() && viewEl.scrollHeight <= viewEl.clientHeight + 240) {
      setTimeout(() => { if (canLoad()) trigger(); }, 80);
    }
  };

  sentinel._io = new IntersectionObserver((entries) => {
    if (entries[0].isIntersecting) trigger();
  }, { root: viewEl, rootMargin: '600px' });
  sentinel._io.observe(sentinel);

  let ticking = false;
  viewEl._scrollHandler = () => {
    if (ticking) return;
    ticking = true;
    requestAnimationFrame(() => {
      ticking = false;
      if (viewEl.scrollHeight - viewEl.scrollTop - viewEl.clientHeight < 700) {
        trigger();
      }
    });
  };
  viewEl.addEventListener('scroll', viewEl._scrollHandler, { passive: true });

  if (moreBtn) {
    moreBtn.onclick = () => trigger();
  }
  updateBtn();

  // Immediately check if we need more items to fill a tall screen
  if (canLoad() && viewEl.scrollHeight <= viewEl.clientHeight + 240) {
    setTimeout(trigger, 60);
  }
}

/* ---------- BROWSE (Movies / TV — Latest pages + Full ID Catalogue) ---------- */
async function renderBrowse(kind) {
  const viewEl = kind === 'movies' ? $('#view-movies') : $('#view-tv');
  const grid = kind === 'movies' ? $('#movies-grid') : $('#tv-grid');
  const sentinel = kind === 'movies' ? $('#movies-sentinel') : $('#tv-sentinel');
  const moreBtn = kind === 'movies' ? $('#movies-more') : $('#tv-more');
  const countEl = kind === 'movies' ? $('#movies-count') : $('#tv-count');
  const bucket = kind === 'movies' ? state.moviePages : state.tvPages;
  const srcGroup = kind === 'movies' ? '#movies-source .seg' : '#tv-source .seg';

  $$(srcGroup).forEach((b) => b.classList.toggle('active', b.dataset.src === bucket.source));
  if (kind === 'movies') {
    const filterBar = $('#movies-filter');
    if (filterBar) filterBar.hidden = bucket.source === 'all';
    $$('#movies-filter .seg').forEach((b) => b.classList.toggle('active', b.dataset.q === bucket.filter));
  }

  if (bucket.source === 'all') {
    if (!bucket.idsLoaded) {
      grid.innerHTML = `<div class="skel-grid">${'<div class="skeleton"></div>'.repeat(18)}</div>`;
      countEl.textContent = 'Loading full catalogue…';
      await loadFullCatalogueIds(kind);
    } else if (grid.children.length === 0 || grid.querySelector('.skel-grid')) {
      rebuildBrowseGrid(kind);
    }
    updateBrowseCount(kind, countEl);

    attachInfiniteLoader(
      viewEl,
      sentinel,
      moreBtn,
      () => bucket.idsLoaded && bucket.idsShown < bucket.ids.length && !bucket.loading,
      async () => {
        appendFullCatalogueBatch(kind, 60);
        updateBrowseCount(kind, countEl);
      }
    );
    return;
  }

  if (bucket.items.length === 0) {
    grid.innerHTML = `<div class="skel-grid">${'<div class="skeleton"></div>'.repeat(18)}</div>`;
    await loadBrowsePage(kind, true);
  } else if (grid.children.length === 0 || grid.querySelector('.skel-grid')) {
    rebuildBrowseGrid(kind);
  }
  updateBrowseCount(kind, countEl);

  attachInfiniteLoader(
    viewEl,
    sentinel,
    moreBtn,
    () => !bucket.loading && (bucket.total === null || bucket.loaded < bucket.total),
    async () => {
      await loadBrowsePage(kind, false);
      updateBrowseCount(kind, countEl);
    }
  );
}

async function loadFullCatalogueIds(kind) {
  const bucket = kind === 'movies' ? state.moviePages : state.tvPages;
  if (bucket.loading) return;
  bucket.loading = true;
  const file = kind === 'movies' ? 'movie_imdb.txt' : 'tv_imdb.txt';
  try {
    const r = await fetch(API_IDS(file));
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const text = await r.text();
    bucket.ids = text.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
    bucket.idsLoaded = true;
    bucket.idsShown = 0;
    const grid = kind === 'movies' ? $('#movies-grid') : $('#tv-grid');
    grid.innerHTML = '';
    appendFullCatalogueBatch(kind, 60);
  } catch (e) {
    toast('Catalogue load failed: ' + e.message);
  } finally {
    bucket.loading = false;
  }
}

function appendFullCatalogueBatch(kind, count = 60) {
  const bucket = kind === 'movies' ? state.moviePages : state.tvPages;
  const grid = kind === 'movies' ? $('#movies-grid') : $('#tv-grid');
  const slice = bucket.ids.slice(bucket.idsShown, bucket.idsShown + count);
  if (!slice.length) return;
  bucket.idsShown += slice.length;
  const frag = document.createDocumentFragment();
  const itemKind = kind === 'movies' ? 'movie' : 'tv';
  slice.forEach((id) => {
    frag.appendChild(buildCard({ imdb_id: id, title: id, kind: itemKind }));
  });
  grid.appendChild(frag);
}

function updateBrowseCount(kind, countEl) {
  const bucket = kind === 'movies' ? state.moviePages : state.tvPages;
  if (bucket.source === 'all') {
    countEl.textContent = bucket.idsLoaded
      ? `${bucket.idsShown.toLocaleString()} of ${bucket.ids.length.toLocaleString()} total`
      : 'Loading full catalogue…';
    return;
  }
  const shown = kind === 'movies' && bucket.filter !== 'all'
    ? bucket.items.filter((x) => (x.quality || '').toLowerCase() === bucket.filter.toLowerCase()).length
    : bucket.items.length;
  countEl.textContent = `${shown.toLocaleString()} loaded${bucket.total ? ` · ${(bucket.total * 50).toLocaleString()}+ total` : ''}`;
}

async function loadBrowsePage(kind, replace) {
  const bucket = kind === 'movies' ? state.moviePages : state.tvPages;
  const grid = kind === 'movies' ? $('#movies-grid') : $('#tv-grid');
  if (bucket.loading) return;
  bucket.loading = true;
  const nextPage = bucket.loaded + 1;
  const apiKind = kind === 'movies' ? 'movies' : 'tvshows';
  try {
    const data = await fetchJSON(API_LATEST(apiKind, nextPage));
    bucket.total = data.pages || 1;
    bucket.loaded = nextPage;
    const list = (data.result || []).map((x) => ({ ...x, kind: kind === 'movies' ? 'movie' : 'tv' }));
    bucket.items.push(...list);

    if (bucket.source === 'latest') {
      if (replace || grid.querySelector('.skel-grid')) {
        rebuildBrowseGrid(kind);
      } else {
        const frag = document.createDocumentFragment();
        list.forEach((item) => {
          if (kind === 'movies' && bucket.filter !== 'all' && (item.quality || '').toLowerCase() !== bucket.filter.toLowerCase()) return;
          frag.appendChild(buildCard(item));
        });
        grid.appendChild(frag);
      }
    }
  } catch (e) {
    toast('Load failed: ' + e.message);
  } finally {
    bucket.loading = false;
  }
}

function rebuildBrowseGrid(kind) {
  const grid = kind === 'movies' ? $('#movies-grid') : $('#tv-grid');
  const bucket = kind === 'movies' ? state.moviePages : state.tvPages;
  grid.innerHTML = '';
  if (bucket.source === 'all') {
    const prev = bucket.idsShown;
    bucket.idsShown = 0;
    appendFullCatalogueBatch(kind, prev || 60);
    return;
  }
  const list = kind === 'movies' && bucket.filter !== 'all'
    ? bucket.items.filter((x) => (x.quality || '').toLowerCase() === bucket.filter.toLowerCase())
    : bucket.items;
  const frag = document.createDocumentFragment();
  list.forEach((item) => frag.appendChild(buildCard(item)));
  grid.appendChild(frag);
}

/* ---------- LATEST FEED (append-only) ---------- */
async function renderLatest() {
  $$('#latest-tabs .seg').forEach((t) => t.classList.toggle('active', t.dataset.kind === state.latest.kind));
  const viewEl = $('#view-latest');
  const feed = $('#latest-feed');
  const sentinel = $('#latest-sentinel');
  const moreBtn = $('#latest-more');

  if (state.latest.items.length === 0) {
    feed.innerHTML = '<div class="skeleton" style="height:76px;margin-bottom:10px"></div>'.repeat(8);
    await loadLatestPage(true);
  } else if (feed.children.length === 0) {
    appendLatestRows(state.latest.items, 0);
  }

  attachInfiniteLoader(
    viewEl,
    sentinel,
    moreBtn,
    () => !state.latest.loading && (state.latest.total === null || state.latest.page < state.latest.total),
    async () => { await loadLatestPage(false); }
  );
}

async function loadLatestPage(replace) {
  if (state.latest.loading) return;
  state.latest.loading = true;
  const next = state.latest.page + 1;
  const startIdx = state.latest.items.length;
  try {
    const data = await fetchJSON(API_LATEST(state.latest.kind, next));
    state.latest.total = data.pages || 1;
    state.latest.page = next;
    const mapped = (data.result || []).map((x) => ({
      ...x,
      kind: state.latest.kind === 'movies' ? 'movie'
        : state.latest.kind === 'tvshows' ? 'tv'
        : 'episode',
    }));
    state.latest.items.push(...mapped);
    if (replace) $('#latest-feed').innerHTML = '';
    appendLatestRows(mapped, replace ? 0 : startIdx);
  } catch (e) {
    toast('Load failed: ' + e.message);
  } finally {
    state.latest.loading = false;
  }
}

function appendLatestRows(items, startIdx) {
  const feed = $('#latest-feed');
  const frag = document.createDocumentFragment();
  items.forEach((item, offset) => {
    const i = startIdx + offset;
    const el = document.createElement('div');
    el.className = 'feed-item';
    el.tabIndex = 0;

    const rawTitle = item.title || item.show_title || 'Untitled';
    const parsed = splitTitleYear(rawTitle, item.year);
    const metaParts = [];
    if (parsed.year) metaParts.push(parsed.year);
    if (item.season != null && item.episode != null) metaParts.push(`S${item.season} · E${item.episode}`);
    if (item.time_added) metaParts.push(item.time_added.split(' ')[0]);

    el.innerHTML = `
      <div class="feed-idx">${String(i + 1).padStart(2, '0')}</div>
      <div class="feed-thumb" style="--card-hue:${hashHue(parsed.title)}">${escapeHtml(getMonogram(parsed.title))}</div>
      <div class="feed-main">
        <div class="feed-title">${escapeHtml(parsed.title)}</div>
        <div class="feed-meta">${escapeHtml(metaParts.join(' · ') || 'Available now')}</div>
      </div>
      <div class="feed-right">
        ${item.quality ? `<span class="pill pill-accent">${escapeHtml(item.quality)}</span>` : ''}
        <span class="feed-chevron">${CHEV_SVG}</span>
      </div>
    `;

    observeHydrate(el, item, (info) => {
      if (info.poster) {
        item.poster = info.poster;
        const th = el.querySelector('.feed-thumb');
        if (th && !th.querySelector('img')) {
          const img = document.createElement('img');
          img.alt = '';
          img.onload = () => img.classList.add('loaded');
          img.src = safeUrl(info.poster);
          th.appendChild(img);
        }
      }
      if (info.imdb_rating) {
        const right = el.querySelector('.feed-right');
        if (right && !right.querySelector('.pill-gold')) {
          const r = document.createElement('span');
          r.className = 'pill pill-gold';
          r.textContent = `★ ${Number(info.imdb_rating).toFixed(1)}`;
          right.insertBefore(r, right.firstChild);
        }
      }
    });

    el.onclick = () => {
      if (state.latest.kind === 'movies') openDetails(item);
      else if (state.latest.kind === 'tvshows') openDetails(item);
      else openEpisode(item);
    };
    el.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); el.click(); } };
    frag.appendChild(el);
  });
  feed.appendChild(frag);
}

/* ---------- SEARCH (All loaded content + progressive full-catalogue indexing) ---------- */
let searchDebounce = null;

function collectSearchPool() {
  const map = new Map();
  const add = (item) => {
    const id = getItemId(item);
    const kind = getItemKind(item);
    if (!id || kind === 'episode') return;
    const key = `${kind}:${id}`;
    if (!map.has(key)) map.set(key, item);
  };
  state.searchItems.forEach(add);
  state.moviePages.items.forEach(add);
  state.tvPages.items.forEach(add);
  state.latest.items.forEach(add);
  return Array.from(map.values());
}

async function indexMoreSearchPages(batchSize = 6) {
  if (state.searchIndexing) return 0;
  state.searchIndexing = true;
  const loadBtn = $('#search-load-more');
  if (loadBtn) {
    loadBtn.disabled = true;
    loadBtn.textContent = 'Loading…';
  }
  let added = 0;
  try {
    const mStart = state.searchMoviesPage + 1;
    const tStart = state.searchTvPage + 1;
    const mPages = [];
    const tPages = [];
    for (let i = 0; i < batchSize; i++) {
      if (state.searchMoviesTotal === null || mStart + i <= state.searchMoviesTotal) mPages.push(mStart + i);
      if (state.searchTvTotal === null || tStart + i <= state.searchTvTotal) tPages.push(tStart + i);
    }

    const [mRes, tRes] = await Promise.all([
      Promise.all(mPages.map((p) => fetchJSON(API_LATEST('movies', p)).catch(() => null))),
      Promise.all(tPages.map((p) => fetchJSON(API_LATEST('tvshows', p)).catch(() => null))),
    ]);

    mRes.forEach((data, idx) => {
      if (!data) return;
      if (data.pages) state.searchMoviesTotal = data.pages;
      state.searchMoviesPage = Math.max(state.searchMoviesPage, mPages[idx]);
      (data.result || []).forEach((x) => {
        state.searchItems.push({ ...x, kind: 'movie' });
        added++;
      });
    });

    tRes.forEach((data, idx) => {
      if (!data) return;
      if (data.pages) state.searchTvTotal = data.pages;
      state.searchTvPage = Math.max(state.searchTvPage, tPages[idx]);
      (data.result || []).forEach((x) => {
        state.searchItems.push({ ...x, kind: 'tv' });
        added++;
      });
    });
    state.searchLoaded = true;
  } finally {
    state.searchIndexing = false;
    if (loadBtn) {
      loadBtn.disabled = false;
      const moreAvail = (state.searchMoviesTotal === null || state.searchMoviesPage < state.searchMoviesTotal) ||
                        (state.searchTvTotal === null || state.searchTvPage < state.searchTvTotal);
      loadBtn.hidden = !moreAvail;
      loadBtn.textContent = 'Load 10 more pages';
    }
  }
  return added;
}

function renderSearchMatchBatch(append = false) {
  const results = $('#search-results');
  const moreResBtn = $('#search-more-results');
  if (!append) results.innerHTML = '';
  const start = append ? results.children.length : 0;
  const end = Math.min(state.searchMatches.length, state.searchShown);
  const frag = document.createDocumentFragment();
  for (let i = start; i < end; i++) {
    frag.appendChild(buildCard(state.searchMatches[i]));
  }
  results.appendChild(frag);
  if (moreResBtn) {
    moreResBtn.hidden = end >= state.searchMatches.length;
    if (!moreResBtn.hidden) {
      moreResBtn.textContent = `Show more (${(state.searchMatches.length - end).toLocaleString()} remaining)`;
    }
  }
}

async function renderSearch() {
  const input = $('#search-input');
  const clearBtn = $('#search-clear');
  const results = $('#search-results');
  const empty = $('#search-empty');
  const status = $('#search-status');
  const loadBtn = $('#search-load-more');
  const moreResBtn = $('#search-more-results');

  $$('#search-filter .seg').forEach((b) => {
    b.classList.toggle('active', b.dataset.kind === state.searchFilter);
  });

  if (!state.searchLoaded) {
    status.textContent = 'Indexing VidSrc catalogue…';
    results.innerHTML = `<div class="skel-grid">${'<div class="skeleton"></div>'.repeat(12)}</div>`;
    await indexMoreSearchPages(6);
  }

  const runSearch = async () => {
    const q = input.value.trim();
    clearBtn.hidden = !q;
    state.searchShown = 120;

    const pool = collectSearchPool();
    const filteredPool = pool.filter((x) => state.searchFilter === 'all' || x.kind === state.searchFilter);

    if (!q) {
      state.searchMatches = filteredPool;
      status.textContent = `${filteredPool.length.toLocaleString()} searchable titles loaded (Movies p.${state.searchMoviesPage}${state.searchMoviesTotal ? `/${state.searchMoviesTotal}` : ''} · TV p.${state.searchTvPage}${state.searchTvTotal ? `/${state.searchTvTotal}` : ''}). Paste any IMDB / TMDB ID to look up anything.`;
      renderSearchMatchBatch(false);
      empty.hidden = true;
      return;
    }

    const lower = q.toLowerCase();
    const localHits = filteredPool.filter((x) =>
      String(x.title || x.cleanTitle || '').toLowerCase().includes(lower) ||
      String(x.imdb_id || '').toLowerCase() === lower ||
      String(x.tmdb_id || '') === lower
    );

    // Direct API lookup if query looks like an IMDB or TMDB ID
    const isImdb = /^tt\d{5,}$/i.test(q);
    const isTmdb = /^\d{2,}$/.test(q);
    let directHits = [];
    if (isImdb || isTmdb) {
      status.textContent = `Looking up ${q} on VidSrc…`;
      const lookups = [];
      if (state.searchFilter !== 'tv') lookups.push(fetchJSON(API_INFO_MOVIE(q), INFO_TTL).catch(() => null));
      if (state.searchFilter !== 'movie') lookups.push(fetchJSON(API_INFO_TV(q), INFO_TTL).catch(() => null));
      const found = await Promise.all(lookups);
      directHits = found
        .filter((x) => x && x.status_code === 200)
        .map((x) => ({ ...x, kind: x.type === 'movie' ? 'movie' : 'tv' }));
    }

    const seen = new Set();
    state.searchMatches = [...directHits, ...localHits].filter((x) => {
      const k = `${getItemKind(x)}:${getItemId(x)}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });

    renderSearchMatchBatch(false);
    empty.hidden = state.searchMatches.length > 0;
    status.textContent = state.searchMatches.length
      ? `${state.searchMatches.length.toLocaleString()} result${state.searchMatches.length === 1 ? '' : 's'} for “${q}” across ${filteredPool.length.toLocaleString()} loaded titles`
      : `0 matches in ${filteredPool.length.toLocaleString()} loaded titles — click “Load 10 more pages” or paste an IMDB/TMDB ID.`;
  };

  if (loadBtn) {
    loadBtn.hidden = !(
      (state.searchMoviesTotal === null || state.searchMoviesPage < state.searchMoviesTotal) ||
      (state.searchTvTotal === null || state.searchTvPage < state.searchTvTotal)
    );
    loadBtn.onclick = async () => {
      await indexMoreSearchPages(10);
      await runSearch();
    };
  }
  if (moreResBtn) {
    moreResBtn.onclick = () => {
      state.searchShown += 120;
      renderSearchMatchBatch(true);
    };
  }

  input.oninput = () => {
    clearTimeout(searchDebounce);
    searchDebounce = setTimeout(runSearch, 180);
  };
  clearBtn.onclick = () => {
    input.value = '';
    runSearch();
    input.focus();
  };
  $('#search-id-btn').onclick = openIdModal;
  runSearch();
}

/* ---------- OPEN BY ID MODAL ---------- */
function openIdModal() {
  state.lastFocused = document.activeElement;
  const modal = $('#id-modal');
  modal.hidden = false;
  const inp = $('#id-input');
  inp.value = '';
  setTimeout(() => inp.focus(), 40);
}

function closeIdModal() {
  $('#id-modal').hidden = true;
  if (state.lastFocused && state.lastFocused.focus) {
    state.lastFocused.focus({ preventScroll: true });
  }
}

/* ---------- DETAILS MODAL ---------- */
function closeModal() {
  $('#modal').hidden = true;
  if (state.lastFocused && state.lastFocused.focus) {
    state.lastFocused.focus({ preventScroll: true });
  }
}

async function openDetails(item) {
  state.lastFocused = document.activeElement;
  const modal = $('#modal');
  const body = $('#modal-body');
  const bd = $('#modal-backdrop');
  modal.hidden = false;
  bd.style.backgroundImage = 'none';
  body.innerHTML = '<div class="skeleton" style="height:260px;width:100%"></div>';
  setTimeout(() => $('#modal-close').focus(), 40);

  const id = getItemId(item);
  if (!id) {
    body.innerHTML = '<div class="empty">No ID available for this title.</div>';
    return;
  }

  const isMovie = getItemKind(item) === 'movie';

  try {
    let info;
    let resolvedMovie = isMovie;
    if (item.autoDetect) {
      info = await fetchJSON(API_INFO_MOVIE(id), INFO_TTL).catch(() => null);
      if (!info || info.status_code !== 200) {
        info = await fetchJSON(API_INFO_TV(id), INFO_TTL);
        resolvedMovie = false;
      } else {
        resolvedMovie = true;
      }
    } else {
      info = isMovie
        ? await fetchJSON(API_INFO_MOVIE(id), INFO_TTL)
        : await fetchJSON(API_INFO_TV(id), INFO_TTL);
    }

    const parsed = splitTitleYear(info.title || item.title || item.show_title || 'Untitled', info.year);
    const poster = safeUrl(info.poster || item.poster);
    const saved = getProgress(id);

    if (poster) bd.style.backgroundImage = `url("${poster}")`;

    const posterHtml = poster
      ? `<div class="modal-poster-wrap"><img class="modal-poster" src="${poster}" alt="" /></div>`
      : `<div class="modal-poster-wrap"><div class="card-fallback" style="--card-hue:${hashHue(parsed.title)}"><div class="card-fallback-mark">${escapeHtml(getMonogram(parsed.title))}</div><div class="card-fallback-title">${escapeHtml(parsed.title)}</div></div></div>`;

    const pills = [
      `<span class="pill pill-accent">${resolvedMovie ? 'Movie' : 'TV Series'}</span>`,
      parsed.year ? `<span class="pill pill-glass">${escapeHtml(parsed.year)}</span>` : '',
      info.imdb_rating ? `<span class="pill pill-gold">★ ${Number(info.imdb_rating).toFixed(1)}</span>` : '',
      info.quality ? `<span class="pill pill-glass">${escapeHtml(info.quality)}</span>` : '',
      !resolvedMovie && info.total_episodes ? `<span class="pill pill-glass">${info.total_episodes} Episodes</span>` : '',
    ].filter(Boolean).join('');

    const ids = [
      info.imdb_id ? `<span class="id-chip">IMDB ${escapeHtml(info.imdb_id)}</span>` : '',
      info.tmdb_id ? `<span class="id-chip">TMDB ${escapeHtml(info.tmdb_id)}</span>` : '',
    ].filter(Boolean).join('');

    if (resolvedMovie) {
      const canResume = saved && saved.progress > 15 && !saved.completed;
      body.innerHTML = `
        ${posterHtml}
        <div class="modal-info">
          <h3>${escapeHtml(parsed.title)}</h3>
          <div class="modal-pills">${pills}</div>
          <div class="modal-ids">${ids}</div>
          <div class="modal-actions">
            <button class="btn btn-primary" id="modal-play" tabindex="0">
              ${PLAY_SVG}
              <span>${canResume ? `Resume (${formatDuration(saved.progress)})` : 'Play Movie'}</span>
            </button>
            ${canResume ? `<button class="btn btn-glass" id="modal-restart" tabindex="0">Start Over</button>` : ''}
          </div>
        </div>
      `;
      $('#modal-play').onclick = () => {
        modal.hidden = true;
        if (canResume) openMovie({ ...item, ...info }, saved.progress);
        else openMovie({ ...item, ...info }, 0);
      };
      const rs = $('#modal-restart');
      if (rs) rs.onclick = () => { modal.hidden = true; openMovie({ ...item, ...info }, 0); };
      setTimeout(() => $('#modal-play')?.focus(), 50);
    } else {
      const seasons = (info.seasons || []).slice().sort((a, b) => a.season - b.season);
      const activeSeason = saved?.season || seasons[0]?.season || 1;
      const seasonBtns = seasons.map((s) =>
        `<button class="season-btn${s.season === activeSeason ? ' on' : ''}" data-season="${s.season}" tabindex="0">S${s.season} · ${s.episodes} eps</button>`
      ).join('');

      body.innerHTML = `
        ${posterHtml}
        <div class="modal-info">
          <h3>${escapeHtml(parsed.title)}</h3>
          <div class="modal-pills">${pills}</div>
          <div class="modal-ids">${ids}</div>
          <div class="modal-actions">
            <button class="btn btn-primary" id="modal-play" tabindex="0">
              ${PLAY_SVG}
              <span>${saved?.season ? `Resume S${saved.season} E${saved.episode || 1}` : 'Watch Series'}</span>
            </button>
          </div>
          ${seasons.length ? `
            <div class="modal-section-label">Seasons</div>
            <div class="season-row" id="season-row">${seasonBtns}</div>
            <div class="modal-section-label" id="ep-grid-label">Episodes</div>
            <div class="episode-grid" id="modal-ep-grid"></div>
          ` : `<p class="empty-sub">Use the built-in season/episode picker inside the player.</p>`}
        </div>
      `;

      $('#modal-play').onclick = () => {
        modal.hidden = true;
        if (saved?.season) {
          openTVShow({ ...item, ...info, season: saved.season, episode: saved.episode || 1 }, saved.progress || 0);
        } else {
          openTVShow({ ...item, ...info });
        }
      };

      const renderModalEpisodes = (seasonNum) => {
        const sObj = seasons.find((x) => x.season === seasonNum) || seasons[0];
        if (!sObj) return;
        $$('#season-row .season-btn').forEach((b) => b.classList.toggle('on', parseInt(b.dataset.season, 10) === sObj.season));
        const lbl = $('#ep-grid-label');
        if (lbl) lbl.textContent = `Season ${sObj.season} · ${sObj.episodes} Episodes${sObj.quality ? ` · ${sObj.quality}` : ''}`;
        const eg = $('#modal-ep-grid');
        if (!eg) return;
        const start = sObj.first_episode || 1;
        const end = sObj.last_episode || (start + (sObj.episodes || 1) - 1);
        const btns = [];
        for (let e = start; e <= end; e++) {
          btns.push(`<button class="ep-btn${saved?.season === sObj.season && saved?.episode === e ? ' on' : ''}" data-ep="${e}" tabindex="0">E${e}</button>`);
        }
        eg.innerHTML = btns.join('');
        eg.querySelectorAll('.ep-btn').forEach((b) => {
          b.onclick = () => {
            modal.hidden = true;
            openTVShow({ ...item, ...info, season: sObj.season, episode: parseInt(b.dataset.ep, 10) });
          };
        });
      };

      if (seasons.length) {
        renderModalEpisodes(activeSeason);
        $$('#season-row .season-btn').forEach((b) => {
          b.onclick = () => renderModalEpisodes(parseInt(b.dataset.season, 10));
        });
      }
      setTimeout(() => $('#modal-play')?.focus(), 50);
    }
  } catch (e) {
    body.innerHTML = `
      <div class="modal-info">
        <h3>${escapeHtml(item.title || item.show_title || 'Details')}</h3>
        <div class="modal-pills"><span class="pill pill-glass">Metadata unavailable</span></div>
        <p class="empty-sub" style="margin-bottom:18px">${escapeHtml(e.message || 'Could not load info from VidSrc.')}</p>
        <button class="btn btn-primary" id="modal-play" tabindex="0">${PLAY_SVG}<span>Try Playing Anyway</span></button>
      </div>
    `;
    $('#modal-play').onclick = () => {
      modal.hidden = true;
      if (isMovie) openMovie(item);
      else openTVShow(item);
    };
  }
}

/* ---------- PLAYER ---------- */
let currentPlayer = { kind: null, id: null, season: null, episode: null, meta: null };

function openMovie(item, startAt = 0) {
  const id = getItemId(item);
  if (!id) return toast('No ID available');
  const parsed = splitTitleYear(item.cleanTitle || item.title, item.year);
  currentPlayer = { kind: 'movie', id, season: null, episode: null, meta: item };
  playUrl(buildEmbedUrl('movie', id, null, null, startAt), parsed.title, parsed.year || '', item.quality || '', item);
}

function openEpisode(item, startAt = 0) {
  const id = getItemId(item);
  if (!id) return toast('No ID available');
  const parsed = splitTitleYear(item.show_title || item.title, item.year);
  currentPlayer = { kind: 'episode', id, season: item.season, episode: item.episode, meta: item };
  const sub = item.season != null ? `Season ${item.season} · Episode ${item.episode}` : '';
  playUrl(buildEmbedUrl('tv', id, item.season, item.episode, startAt), parsed.title, sub, item.quality || '', item);
}

function openTVShow(item, startAt = 0) {
  const id = getItemId(item);
  if (!id) return toast('No ID available');
  const parsed = splitTitleYear(item.cleanTitle || item.title, item.year);
  currentPlayer = { kind: 'tv', id, season: item.season || null, episode: item.episode || null, meta: item };
  const sub = item.season ? `Season ${item.season} · Episode ${item.episode || 1}` : 'Series Picker';
  playUrl(buildEmbedUrl('tv', id, item.season, item.season ? (item.episode || 1) : null, startAt), parsed.title, sub, item.quality || '', item);
}

function openProgress(item) {
  const id = getItemId(item);
  if (!id) return toast('No ID available');
  if (item.kind === 'movie') openMovie(item, item.progress || 0);
  else openEpisode(item, item.progress || 0);
}

async function openById(raw) {
  const parts = String(raw || '').split(':').map((x) => x.trim()).filter(Boolean);
  if (!parts.length) return toast('Enter an IMDB or TMDB ID');
  const id = parts[0];
  if (parts.length >= 2) {
    const s = parseInt(parts[1], 10) || 1;
    const e = parseInt(parts[2], 10) || 1;
    currentPlayer = { kind: 'tv', id, season: s, episode: e, meta: { title: id } };
    playUrl(buildEmbedUrl('tv', id, s, e, 0), id, `Season ${s} · Episode ${e}`, '', { title: id });
    return;
  }
  // Auto-detect whether ID is a movie or TV series via VidSrc /info endpoints
  try {
    const m = await fetchJSON(API_INFO_MOVIE(id), INFO_TTL).catch(() => null);
    if (m && m.status_code === 200) return openMovie(m);
    const t = await fetchJSON(API_INFO_TV(id), INFO_TTL).catch(() => null);
    if (t && t.status_code === 200) return openTVShow(t);
  } catch {}
  openMovie({ imdb_id: /^tt/i.test(id) ? id : undefined, tmdb_id: /^tt/i.test(id) ? undefined : id, title: id });
}

async function playUrl(url, title, subtitle, quality, item) {
  if (state.heroTimer) { clearInterval(state.heroTimer); state.heroTimer = null; }

  $('#player-title').textContent = title;
  const subEl = $('#player-subtitle');
  if (subtitle) {
    subEl.textContent = subtitle;
    subEl.hidden = false;
  } else {
    subEl.hidden = true;
  }

  const qEl = $('#player-quality');
  if (quality) {
    qEl.textContent = quality;
    qEl.hidden = false;
  } else {
    qEl.hidden = true;
  }

  $('#player-deck').hidden = true;
  $('#player-frame').src = url;

  const epRow = $('#player-episodes');
  if (currentPlayer.kind === 'tv' || currentPlayer.kind === 'episode') {
    epRow.hidden = false;
    renderEpisodePicker();
  } else {
    epRow.hidden = true;
    epRow.innerHTML = '';
  }

  showView('player');
  setTimeout(() => $('#player-back').focus(), 60);

  // Save entry in Continue Watching (preserving existing progress if resuming)
  const existing = getProgress(currentPlayer.id);
  saveProgress({
    ...(existing || {}),
    id: currentPlayer.id,
    kind: currentPlayer.kind,
    title,
    poster: item?.poster || existing?.poster || null,
    quality: quality || existing?.quality || null,
    season: currentPlayer.season ?? existing?.season ?? null,
    episode: currentPlayer.episode ?? existing?.episode ?? null,
    progress: existing?.progress || 0,
    duration: existing?.duration || 0,
    updatedAt: Date.now(),
    completed: false,
  });
}

async function renderEpisodePicker() {
  const epRow = $('#player-episodes');
  epRow.innerHTML = '<div class="skeleton" style="height:36px;width:220px;border-radius:99px"></div>';
  try {
    const id = currentPlayer.id;
    const info = await fetchJSON(API_INFO_TV(id), INFO_TTL);
    const seasons = (info.seasons || []).slice().sort((a, b) => a.season - b.season);
    if (!seasons.length) { epRow.hidden = true; return; }

    const currentSeason = currentPlayer.season || seasons[0].season;
    const season = seasons.find((s) => s.season === currentSeason) || seasons[0];

    epRow.innerHTML = '';
    const sSel = document.createElement('select');
    sSel.className = 'ep-select';
    sSel.setAttribute('aria-label', 'Select season');
    seasons.forEach((s) => {
      const o = document.createElement('option');
      o.value = String(s.season);
      o.textContent = `Season ${s.season}`;
      if (s.season === season.season) o.selected = true;
      sSel.appendChild(o);
    });
    sSel.onchange = () => {
      const ns = parseInt(sSel.value, 10);
      currentPlayer.season = ns;
      currentPlayer.episode = 1;
      $('#player-frame').src = buildEmbedUrl('tv', id, ns, 1, 0);
      $('#player-title').textContent = info.title || currentPlayer.meta?.title || 'TV Show';
      $('#player-subtitle').textContent = `Season ${ns} · Episode 1`;
      $('#player-subtitle').hidden = false;
      renderEpisodePicker();
    };
    epRow.appendChild(sSel);

    const start = season.first_episode || 1;
    const end = season.last_episode || (start + (season.episodes || 1) - 1);
    for (let e = start; e <= end; e++) {
      const b = document.createElement('button');
      const isCur = e === currentPlayer.episode;
      b.className = 'ep-btn' + (isCur ? ' on' : '');
      b.textContent = `E${e}`;
      b.tabIndex = 0;
      b.onclick = () => {
        currentPlayer.season = season.season;
        currentPlayer.episode = e;
        $('#player-frame').src = buildEmbedUrl('tv', id, season.season, e, 0);
        $('#player-title').textContent = info.title || currentPlayer.meta?.title || 'TV Show';
        $('#player-subtitle').textContent = `Season ${season.season} · Episode ${e}`;
        $('#player-subtitle').hidden = false;
        renderEpisodePicker();
      };
      epRow.appendChild(b);
      if (isCur) setTimeout(() => b.scrollIntoView({ inline: 'center', block: 'nearest' }), 50);
    }
  } catch {
    epRow.hidden = true;
  }
}

function sendPlayerCmd(action) {
  const frame = $('#player-frame');
  if (frame && frame.contentWindow) {
    frame.contentWindow.postMessage({ player: true, action }, '*');
    toast(`Player: ${action}`);
  }
}

function toggleFullscreen() {
  const stage = $('#player-stage');
  if (!document.fullscreenElement) {
    if (stage.requestFullscreen) stage.requestFullscreen().catch(() => {});
    else if (stage.webkitRequestFullscreen) stage.webkitRequestFullscreen();
  } else {
    if (document.exitFullscreen) document.exitFullscreen().catch(() => {});
    else if (document.webkitExitFullscreen) document.webkitExitFullscreen();
  }
}

/* ---------- Player Event Listener (VidSrc postMessage API) ---------- */
window.addEventListener('message', (e) => {
  if (!e.data || e.data.type !== 'PLAYER_EVENT') return;
  const d = e.data.data || {};
  const info = d.player_info || {};
  const status = d.player_status;
  const progress = Number(d.player_progress) || 0;
  const duration = Number(d.player_duration) || 0;

  const id = info.imdb || info.tmdb || currentPlayer.id;
  if (!id) return;

  const existing = state.progress[id] || {};
  const rec = {
    ...existing,
    id,
    kind: info.mediaType === 'tv' ? 'episode' : (existing.kind || 'movie'),
    title: existing.title || currentPlayer.meta?.cleanTitle || currentPlayer.meta?.title || currentPlayer.meta?.show_title || 'Untitled',
    poster: existing.poster || currentPlayer.meta?.poster || null,
    quality: existing.quality || currentPlayer.meta?.quality || null,
    season: info.season != null ? info.season : existing.season,
    episode: info.episode != null ? info.episode : existing.episode,
    progress,
    duration: duration || existing.duration || 0,
    updatedAt: Date.now(),
    completed: status === 'completed' ? true : (existing.completed || false),
  };

  if (status === 'playing' || status === 'paused' || status === 'seeked' || status === 'completed') {
    saveProgress(rec);
  }
});

/* ---------- SETTINGS ---------- */
function renderSettings() {
  // Swatches
  const sw = $('#swatches');
  sw.innerHTML = '';
  ACCENTS.forEach((color) => {
    const b = document.createElement('button');
    b.className = 'swatch' + (state.accent.toLowerCase() === color.toLowerCase() ? ' on' : '');
    b.style.background = color;
    b.tabIndex = 0;
    b.setAttribute('aria-label', `Accent ${color}`);
    b.onclick = () => {
      state.accent = color;
      applyTheme();
      renderSettings();
    };
    sw.appendChild(b);
  });

  // Glass slider & presets
  const slider = $('#glass-slider');
  const val = $('#glass-val');
  const updatePresets = () => {
    $$('#glass-presets .preset-btn').forEach((p) => {
      p.classList.toggle('on', parseInt(p.dataset.val, 10) === state.glass);
    });
  };
  slider.value = String(state.glass);
  val.textContent = String(state.glass);
  updatePresets();
  slider.oninput = () => {
    state.glass = parseInt(slider.value, 10);
    val.textContent = String(state.glass);
    applyTheme();
    updatePresets();
  };
  $$('#glass-presets .preset-btn').forEach((p) => {
    p.onclick = () => {
      state.glass = parseInt(p.dataset.val, 10);
      slider.value = String(state.glass);
      val.textContent = String(state.glass);
      applyTheme();
      updatePresets();
    };
  });

  // VidSrc Playback toggles & inputs
  const setToggle = (id, checked, onChange) => {
    const el = $(id);
    el.setAttribute('aria-checked', String(checked));
    el.onclick = () => {
      const next = el.getAttribute('aria-checked') !== 'true';
      el.setAttribute('aria-checked', String(next));
      onChange(next);
      saveOpts();
    };
  };
  setToggle('#opt-autoplay', state.opts.autoplay, (v) => { state.opts.autoplay = v; });
  setToggle('#opt-autonext', state.opts.autonext, (v) => { state.opts.autonext = v; });

  const subInp = $('#opt-sublang');
  subInp.value = state.opts.subLang;
  subInp.onchange = () => {
    state.opts.subLang = subInp.value.trim();
    saveOpts();
    toast(state.opts.subLang ? `Subtitle language: ${state.opts.subLang}` : 'Subtitles: Auto');
  };

  const domInp = $('#opt-domain');
  domInp.value = state.opts.domain;
  domInp.onchange = () => {
    const v = domInp.value.trim();
    if (v && !/^https?:\/\//i.test(v)) {
      toast('Domain must start with https://');
      return;
    }
    state.opts.domain = v;
    saveOpts();
    toast(v ? `Using custom domain` : `Using default (${DEFAULT_VIDS})`);
  };

  // Continue Watching count + two-tap safe clear
  const count = Object.keys(state.progress).length;
  $('#progress-count-hint').textContent = count
    ? `${count} saved item${count === 1 ? '' : 's'} in Continue Watching.`
    : 'No saved watch progress yet.';

  const clearBtn = $('#clear-progress');
  clearBtn.textContent = 'Clear';
  clearBtn.dataset.armed = '0';
  clearBtn.onclick = () => {
    if (count === 0) return toast('Nothing to clear');
    if (clearBtn.dataset.armed !== '1') {
      clearBtn.dataset.armed = '1';
      clearBtn.textContent = 'Confirm?';
      setTimeout(() => {
        if (clearBtn.dataset.armed === '1') {
          clearBtn.dataset.armed = '0';
          clearBtn.textContent = 'Clear';
        }
      }, 3500);
      return;
    }
    clearBtn.dataset.armed = '0';
    clearBtn.textContent = 'Clear';
    clearProgress();
  };

  $('#clear-cache').onclick = clearAllCache;
}

/* ---------- 2D Spatial D-Pad Navigation ---------- */
function getFocusableElements() {
  if (!$('#id-modal').hidden) {
    return Array.from($('#id-modal').querySelectorAll('button, input, [tabindex]:not([tabindex="-1"])'))
      .filter((el) => el.offsetParent !== null);
  }
  if (!$('#modal').hidden) {
    return Array.from($('#modal').querySelectorAll('button, input, select, [tabindex]:not([tabindex="-1"])'))
      .filter((el) => el.offsetParent !== null);
  }
  const view = $(`#view-${state.view}`);
  if (!view) return [];
  const railItems = $$('#rail .rail-item').filter((el) => el.offsetParent !== null);
  const viewEls = Array.from(view.querySelectorAll(
    'button, .card, .feed-item, input, select, [tabindex]:not([tabindex="-1"])'
  )).filter((el) => el.offsetParent !== null && !el.hidden);
  return [...railItems, ...viewEls];
}

function findSpatialNext(current, candidates, dir) {
  const cr = current.getBoundingClientRect();
  const cx = cr.left + cr.width / 2;
  const cy = cr.top + cr.height / 2;

  let best = null;
  let bestScore = Infinity;

  for (const el of candidates) {
    if (el === current) continue;
    const r = el.getBoundingClientRect();
    const x = r.left + r.width / 2;
    const y = r.top + r.height / 2;
    const dx = x - cx;
    const dy = y - cy;

    let valid = false;
    let primary = 0;
    let secondary = 0;

    if (dir === 'ArrowRight') { valid = dx > 12; primary = dx; secondary = Math.abs(dy); }
    else if (dir === 'ArrowLeft') { valid = dx < -12; primary = -dx; secondary = Math.abs(dy); }
    else if (dir === 'ArrowDown') { valid = dy > 12; primary = dy; secondary = Math.abs(dx); }
    else if (dir === 'ArrowUp') { valid = dy < -12; primary = -dy; secondary = Math.abs(dx); }

    if (!valid) continue;
    // Penalize cross-axis drift so rows & columns feel crisp on D-pad
    const score = primary + secondary * 2.2;
    if (score < bestScore) {
      bestScore = score;
      best = el;
    }
  }
  return best;
}

function onKey(e) {
  const key = e.key;

  // Modals take top priority
  if (!$('#id-modal').hidden) {
    if (key === 'Escape' || (key === 'Backspace' && e.target.tagName !== 'INPUT')) {
      e.preventDefault();
      closeIdModal();
      return;
    }
  }
  if (!$('#modal').hidden) {
    if (key === 'Escape' || key === 'Backspace') {
      e.preventDefault();
      closeModal();
      return;
    }
  }

  // Player back shortcut
  if (state.view === 'player') {
    if (key === 'Escape' || key === 'Backspace') {
      e.preventDefault();
      $('#player-back').click();
    }
    return;
  }

  // Don't hijack arrow keys inside text inputs / selects / range sliders
  const tag = document.activeElement?.tagName;
  const type = document.activeElement?.type;
  if (tag === 'INPUT' && (type === 'range' || type === 'text' || type === 'search' || type === 'url')) {
    if (key === 'ArrowLeft' || key === 'ArrowRight') return;
  }
  if (tag === 'SELECT') return;

  if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(key)) return;
  e.preventDefault();

  const focusables = getFocusableElements();
  if (!focusables.length) return;
  const active = document.activeElement;
  if (!focusables.includes(active)) {
    focusables[0].focus({ preventScroll: true });
    focusables[0].scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'smooth' });
    return;
  }

  const next = findSpatialNext(active, focusables, key);
  if (next) {
    next.focus({ preventScroll: true });
    next.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'smooth' });
  }
}

/* ---------- Boot ---------- */
function boot() {
  applyTheme();

  // Rail nav
  $$('.rail-item').forEach((r) => {
    r.onclick = () => showView(r.dataset.view);
    r.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); r.click(); } };
  });

  // Movies source toggle (Latest vs Full Catalogue IDs)
  $$('#movies-source .seg').forEach((b) => {
    b.onclick = () => {
      state.moviePages.source = b.dataset.src;
      $('#movies-grid').innerHTML = '';
      renderBrowse('movies');
    };
  });

  // TV source toggle (Latest vs Full Catalogue IDs)
  $$('#tv-source .seg').forEach((b) => {
    b.onclick = () => {
      state.tvPages.source = b.dataset.src;
      $('#tv-grid').innerHTML = '';
      renderBrowse('tv');
    };
  });

  // Movies quality filter
  $$('#movies-filter .seg').forEach((b) => {
    b.onclick = () => {
      state.moviePages.filter = b.dataset.q;
      $$('#movies-filter .seg').forEach((x) => x.classList.toggle('active', x === b));
      rebuildBrowseGrid('movies');
      updateBrowseCount('movies', $('#movies-count'));
    };
  });

  // Latest tabs
  $$('#latest-tabs .seg').forEach((t) => {
    t.onclick = () => {
      if (state.latest.kind === t.dataset.kind) return;
      state.latest = { kind: t.dataset.kind, page: 0, total: null, items: [], loading: false };
      $('#latest-feed').innerHTML = '';
      renderLatest();
    };
  });

  // Search filter
  $$('#search-filter .seg').forEach((b) => {
    b.onclick = () => {
      state.searchFilter = b.dataset.kind;
      $$('#search-filter .seg').forEach((x) => x.classList.toggle('active', x === b));
      renderSearch();
    };
  });

  // Details modal close
  $('#modal-close').onclick = closeModal;
  $('#modal').onclick = (e) => { if (e.target.id === 'modal') closeModal(); };

  // Open by ID modal wiring
  $('#id-modal-close').onclick = closeIdModal;
  $('#id-modal').onclick = (e) => { if (e.target.id === 'id-modal') closeIdModal(); };
  $$('#id-modal .preset-btn').forEach((b) => {
    b.onclick = () => { $('#id-input').value = b.dataset.id; $('#id-input').focus(); };
  });
  $('#id-launch').onclick = () => {
    const raw = $('#id-input').value.trim();
    if (!raw) return toast('Enter an IMDB or TMDB ID');
    closeIdModal();
    openById(raw);
  };
  $('#id-lookup').onclick = () => {
    const raw = $('#id-input').value.trim();
    if (!raw) return toast('Enter an IMDB or TMDB ID');
    const parts = raw.split(':');
    const id = parts[0].trim();
    closeIdModal();
    openDetails(parts.length >= 2
      ? { imdb_id: /^tt/i.test(id) ? id : undefined, tmdb_id: /^tt/i.test(id) ? undefined : id, kind: 'tv' }
      : { imdb_id: /^tt/i.test(id) ? id : undefined, tmdb_id: /^tt/i.test(id) ? undefined : id, autoDetect: true });
  };
  $('#id-input').onkeydown = (e) => {
    if (e.key === 'Enter') { e.preventDefault(); $('#id-launch').click(); }
  };

  // Player controls
  $('#player-back').onclick = () => {
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    $('#player-frame').src = 'about:blank';
    showView(state.prevView || 'home');
  };
  $('#player-fs').onclick = toggleFullscreen;
  $('#player-ctrl-toggle').onclick = () => {
    const deck = $('#player-deck');
    deck.hidden = !deck.hidden;
  };
  $$('#player-deck .deck-btn').forEach((b) => {
    b.onclick = () => sendPlayerCmd(b.dataset.cmd);
  });

  // Global keyboard / D-pad
  document.addEventListener('keydown', onKey);

  // Start
  showView('home');
}

boot();
