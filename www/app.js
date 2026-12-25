/* ============================================================
   Home Stream — VidSrc-powered TV/mobile streaming shell
   Plain JS. No framework, no build step.
   ============================================================ */

const VIDS = 'https://vidsrc.sh';
const API_LATEST = (kind, page) => `${VIDS}/${kind}/latest/page-${page}.json`;
const API_INFO_MOVIE = (id) => `${VIDS}/info/movie/${id}.json`;
const API_INFO_TV = (id) => `${VIDS}/info/tv/${id}.json`;
const API_INFO_EP = (id, s, e) => `${VIDS}/info/tv/${id}/${s}/${e}.json`;

const EMBED_MOVIE = (id) => `${VIDS}/embed/movie/${id}`;
const EMBED_TV = (id, s, e) => `${VIDS}/embed/tv/${id}/${s}/${e}`;
const EMBED_TV_SHOW = (id) => `${VIDS}/embed/tv/${id}`;

/* ---------- State ---------- */
const state = {
  view: 'home',
  accent: localStorage.getItem('hs_accent') || '#22d3ee',
  glass: parseInt(localStorage.getItem('hs_glass') || '70', 10),
  heroItems: [],
  heroIdx: 0,
  heroTimer: null,
  moviePages: { loaded: 0, total: null, items: [], loading: false },
  tvPages: { loaded: 0, total: null, items: [], loading: false },
  latest: { kind: 'movies', page: 0, total: null, items: [], loading: false },
  searchItems: [],
  searchLoaded: false,
  focusRow: 0,
  focusCardByRow: {},
  progress: JSON.parse(localStorage.getItem('hs_progress') || '{}'),
};

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => Array.from(document.querySelectorAll(sel));

/* ---------- Theme ---------- */
function applyTheme() {
  document.documentElement.style.setProperty('--accent', state.accent);
  const alpha = 0.15 + (state.glass / 100) * 0.55;      // 0.15 → 0.70
  const blur = 2 + (state.glass / 100) * 26;            // 2px → 28px
  document.documentElement.style.setProperty('--glass-alpha', alpha.toFixed(2));
  document.documentElement.style.setProperty('--glass-blur', blur.toFixed(0) + 'px');
  localStorage.setItem('hs_accent', state.accent);
  localStorage.setItem('hs_glass', String(state.glass));
}

/* ---------- Fetch helpers (with cache) ---------- */
const memCache = new Map();
async function fetchJSON(url, ttl = 5 * 60 * 1000) {
  const key = 'hs_cache_' + url;
  const now = Date.now();
  const cached = memCache.get(url) || (() => {
    try { return JSON.parse(localStorage.getItem(key) || 'null'); } catch { return null; }
  })();
  if (cached && now - cached.t < ttl) {
    memCache.set(url, cached);
    return cached.v;
  }
  const r = await fetch(url);
  if (!r.ok) {
    if (cached) return cached.v;
    throw new Error(r.status === 404 ? 'Not available' : 'Network error');
  }
  const v = await r.json();
  const entry = { t: now, v };
  memCache.set(url, entry);
  try { localStorage.setItem(key, JSON.stringify(entry)); } catch {}
  return v;
}

/* ---------- Progress helpers ---------- */
function saveProgress(rec) {
  state.progress[rec.id] = rec;
  localStorage.setItem('hs_progress', JSON.stringify(state.progress));
}
function getProgress(id) { return state.progress[id] || null; }
function clearProgress() {
  state.progress = {};
  localStorage.removeItem('hs_progress');
  toast('Continue Watching cleared');
  if (state.view === 'home') renderHome();
}

/* ---------- Toast ---------- */
let toastTimer;
function toast(msg) {
  const el = $('#toast');
  el.textContent = msg;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, 2200);
}

/* ---------- Navigation ---------- */
function showView(name) {
  state.view = name;
  $$('.view').forEach(v => v.classList.remove('active'));
  const el = $('#view-' + name);
  if (el) el.classList.add('active');
  $$('.rail-item').forEach(r => r.classList.toggle('active', r.dataset.view === name));
  if (name === 'home') renderHome();
  if (name === 'movies') renderBrowse('movies');
  if (name === 'tv') renderBrowse('tv');
  if (name === 'latest') renderLatest();
  if (name === 'search') renderSearch();
  if (name === 'settings') renderSettings();
  if (name !== 'player' && state.heroTimer) {
    clearInterval(state.heroTimer);
    state.heroTimer = null;
  }
  if (name === 'home') startHeroRotation();
}

/* ---------- HOME ---------- */
async function renderHome() {
  const rowsEl = $('#rows');
  rowsEl.innerHTML = '<div class="skel-grid">' + '<div class="skeleton skel-card"></div>'.repeat(6) + '</div>';

  try {
    const [movies, tvshows] = await Promise.all([
      fetchJSON(API_LATEST('movies', 1)),
      fetchJSON(API_LATEST('tvshows', 1)),
    ]);
    const moviesList = (movies.result || []).map(x => ({ ...x, kind: 'movie' }));
    const tvList = (tvshows.result || []).map(x => ({ ...x, kind: 'tv' }));

    // Hero rotates through the first 5 latest movies
    state.heroItems = moviesList.slice(0, 5);
    state.heroIdx = 0;
    renderHero();
    startHeroRotation();

    // Continue watching
    const cw = Object.values(state.progress)
      .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
      .slice(0, 12);
    const cwCards = cw.map(p => ({
      kind: p.kind,
      imdb_id: p.id,
      tmdb_id: p.tmdb,
      title: p.title,
      season: p.season,
      episode: p.episode,
      progress: p.progress,
      duration: p.duration,
      poster: p.poster,
      quality: p.quality,
    }));

    rowsEl.innerHTML = '';
    if (cwCards.length) {
      rowsEl.appendChild(buildRow('Continue Watching', 'Pick up where you left off', cwCards, {
        onCard: (item) => openProgress(item),
        progressMode: true,
      }));
    }
    rowsEl.appendChild(buildRow('Latest Movies', 'Fresh on VidSrc', moviesList));
    rowsEl.appendChild(buildRow('Latest Shows', 'New series added', tvList));

    const eps = await fetchJSON(API_LATEST('episodes', 1));
    const epList = (eps.result || []).slice(0, 20).map(x => ({ ...x, kind: 'episode' }));
    rowsEl.appendChild(buildRow('Latest Episodes', 'New episodes added', epList, {
      onCard: (item) => openEpisode(item),
    }));
  } catch (e) {
    rowsEl.innerHTML = `<div class="empty">Couldn't load content. ${e.message}</div>`;
  }
}

/* ---------- HERO ---------- */
function renderHero() {
  const items = state.heroItems;
  if (!items.length) return;
  const cur = items[state.heroIdx % items.length];
  $('#hero-title').textContent = cur.title || 'Untitled';
  $('#hero-badge').textContent = cur.quality ? cur.quality : 'Latest';
  $('#hero-meta').innerHTML = [
    cur.time_added ? `<span>🕒 ${cur.time_added.split(' ')[0]}</span>` : '',
    cur.quality ? `<span>★ ${cur.quality}</span>` : '',
    cur.tmdb_id ? `<span>TMDB ${cur.tmdb_id}</span>` : '',
  ].filter(Boolean).join('');

  // Backdrop: try poster as hero backdrop
  const bd = document.querySelector('.hero-backdrop');
  if (cur.poster) {
    bd.style.backgroundImage = `url("${cur.poster}")`;
  } else {
    bd.style.backgroundImage = 'none';
  }

  const dots = $('#hero-dots');
  dots.innerHTML = items.map((_, i) =>
    `<button data-i="${i}" class="${i === state.heroIdx % items.length ? 'on' : ''}" aria-label="Hero ${i + 1}"></button>`
  ).join('');
  dots.querySelectorAll('button').forEach(b => {
    b.onclick = () => { state.heroIdx = parseInt(b.dataset.i, 10); renderHero(); };
  });

  $('#hero-play').onclick = () => openMovie(cur);
  $('#hero-info').onclick = () => openDetails(cur);
}

function startHeroRotation() {
  if (state.heroTimer) clearInterval(state.heroTimer);
  state.heroTimer = setInterval(() => {
    if (state.view !== 'home' || state.heroItems.length < 2) return;
    state.heroIdx = (state.heroIdx + 1) % state.heroItems.length;
    renderHero();
  }, 8000);
}

/* ---------- ROW BUILDER ---------- */
function buildRow(title, sub, items, opts = {}) {
  const sec = document.createElement('section');
  sec.className = 'row-section';
  sec.innerHTML = `
    <div class="row-head">
      <div class="row-title">${title}</div>
      <div class="row-sub">${sub || ''}</div>
    </div>
    <div class="row-scroll"></div>
  `;
  const scroll = sec.querySelector('.row-scroll');
  items.forEach((item, i) => {
    scroll.appendChild(buildCard(item, opts, i));
  });
  sec.dataset.rowId = title;
  return sec;
}

function buildCard(item, opts = {}, idx = 0) {
  const el = document.createElement('div');
  el.className = 'card';
  el.tabIndex = 0;
  const poster = item.poster || '';
  const title = item.title || item.show_title || 'Untitled';
  const year = item.year || (item.time_added ? item.time_added.split(' ')[0] : '');
  const quality = item.quality || '';
  const watched = item.kind === 'movie' && getProgress(item.imdb_id)?.completed;
  const prog = opts.progressMode ? item.progress : null;
  const dur = opts.progressMode ? item.duration : null;

  el.innerHTML = `
    ${poster
      ? `<img class="card-poster" src="${poster}" alt="" loading="lazy"
             onerror="this.style.display='none'" />`
      : `<div class="card-poster"></div>`}
    ${quality ? `<div class="card-badge">${quality}</div>` : ''}
    ${watched ? `<div class="card-watched">✓</div>` : ''}
    <div class="card-body">
      <div class="card-title">${escapeHtml(title)}</div>
      <div class="card-meta">
        ${year ? `<span>${year}</span>` : ''}
        ${item.season ? `<span>S${item.season}·E${item.episode}</span>` : ''}
      </div>
    </div>
    ${prog && dur ? `<div class="card-progress"><i style="width:${Math.min(100, (prog / dur) * 100)}%"></i></div>` : ''}
  `;

  el.onclick = () => {
    if (opts.onCard) return opts.onCard(item);
    if (item.kind === 'movie' || (item.embed_url && item.embed_url.includes('/movie/'))) {
      openMovie(item);
    } else if (item.kind === 'episode') {
      openEpisode(item);
    } else {
      openDetails(item);
    }
  };
  el.onkeydown = (e) => {
    if (e.key === 'Enter') { e.preventDefault(); el.click(); }
  };
  // Store on element for focus memory
  el.dataset.cardKey = item.imdb_id || item.tmdb_id || item.embed_url || String(idx);
  el.dataset.cardIndex = idx;
  return el;
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, c => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[c]));
}

/* ---------- BROWSE (movies / tv) ---------- */
async function renderBrowse(kind) {
  const grid = kind === 'movies' ? $('#movies-grid') : $('#tv-grid');
  const sentinel = kind === 'movies' ? $('#movies-sentinel') : $('#tv-sentinel');
  const countEl = kind === 'movies' ? $('#movies-count') : $('#tv-count');
  const bucket = kind === 'movies' ? state.moviePages : state.tvPages;
  const apiKind = kind === 'movies' ? 'movies' : 'tvshows';

  if (bucket.items.length === 0) {
    grid.innerHTML = '<div class="skel-grid">' + '<div class="skeleton"></div>'.repeat(12) + '</div>';
    await loadBrowsePage(kind);
  } else {
    renderBrowseGrid(kind);
  }
  countEl.textContent = `${bucket.items.length} titles${bucket.total ? ` of ${bucket.total * 50}+` : ''}`;

  // Infinite scroll
  if (sentinel._io) sentinel._io.disconnect();
  sentinel._io = new IntersectionObserver(async (entries) => {
    if (entries[0].isIntersecting && !bucket.loading && (bucket.total === null || bucket.loaded < bucket.total)) {
      await loadBrowsePage(kind);
      countEl.textContent = `${bucket.items.length} titles${bucket.total ? ` of ${bucket.total * 50}+` : ''}`;
    }
  }, { rootMargin: '400px' });
  sentinel._io.observe(sentinel);
}

async function loadBrowsePage(kind) {
  const bucket = kind === 'movies' ? state.moviePages : state.tvPages;
  if (bucket.loading) return;
  bucket.loading = true;
  const nextPage = bucket.loaded + 1;
  const apiKind = kind === 'movies' ? 'movies' : 'tvshows';
  try {
    const data = await fetchJSON(API_LATEST(apiKind, nextPage));
    bucket.total = data.pages || 1;
    bucket.loaded = nextPage;
    const list = (data.result || []).map(x => ({ ...x, kind: kind === 'movies' ? 'movie' : 'tv' }));
    bucket.items.push(...list);
    renderBrowseGrid(kind);
  } catch (e) {
    toast('Load failed: ' + e.message);
  } finally {
    bucket.loading = false;
  }
}

function renderBrowseGrid(kind) {
  const grid = kind === 'movies' ? $('#movies-grid') : $('#tv-grid');
  const bucket = kind === 'movies' ? state.moviePages : state.tvPages;
  grid.innerHTML = '';
  bucket.items.forEach((item, i) => grid.appendChild(buildCard(item, {}, i)));
}

/* ---------- LATEST ---------- */
async function renderLatest() {
  $$('#latest-tabs .tab').forEach(t => t.classList.toggle('active', t.dataset.kind === state.latest.kind));
  const feed = $('#latest-feed');
  const sentinel = $('#latest-sentinel');

  // Reset when switching tabs
  if (state.latest.items.length === 0) {
    feed.innerHTML = '<div class="skel-grid">' + '<div class="skeleton" style="height:56px"></div>'.repeat(8) + '</div>';
    await loadLatestPage();
  } else {
    renderLatestFeed();
  }

  if (sentinel._io) sentinel._io.disconnect();
  sentinel._io = new IntersectionObserver(async (entries) => {
    if (entries[0].isIntersecting && !state.latest.loading &&
        (state.latest.total === null || state.latest.page < state.latest.total)) {
      await loadLatestPage();
    }
  }, { rootMargin: '500px' });
  sentinel._io.observe(sentinel);
}

async function loadLatestPage() {
  if (state.latest.loading) return;
  state.latest.loading = true;
  const next = state.latest.page + 1;
  try {
    const data = await fetchJSON(API_LATEST(state.latest.kind, next));
    state.latest.total = data.pages || 1;
    state.latest.page = next;
    (data.result || []).forEach(x => {
      state.latest.items.push({
        ...x,
        kind: state.latest.kind === 'movies' ? 'movie'
            : state.latest.kind === 'tvshows' ? 'tv'
            : 'episode',
      });
    });
    renderLatestFeed();
  } catch (e) {
    toast('Load failed: ' + e.message);
  } finally {
    state.latest.loading = false;
  }
}

function renderLatestFeed() {
  const feed = $('#latest-feed');
  feed.innerHTML = '';
  state.latest.items.forEach((item, i) => {
    const el = document.createElement('div');
    el.className = 'feed-item';
    el.tabIndex = 0;
    const title = item.title || item.show_title || 'Untitled';
    const sub = item.season ? `S${item.season}·E${item.episode} · ${item.year || ''}` : (item.year || '');
    el.innerHTML = `
      <div class="feed-idx">${String(i + 1).padStart(3, '0')}</div>
      <div class="feed-title">${escapeHtml(title)}</div>
      <div class="feed-meta">${sub}</div>
      ${item.quality ? `<div class="feed-q">${item.quality}</div>` : ''}
    `;
    el.onclick = () => {
      if (state.latest.kind === 'movies') openMovie(item);
      else if (state.latest.kind === 'tvshows') openDetails(item);
      else openEpisode(item);
    };
    el.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); el.click(); } };
    feed.appendChild(el);
  });
}

/* ---------- SEARCH ---------- */
async function renderSearch() {
  const input = $('#search-input');
  const results = $('#search-results');
  const empty = $('#search-empty');

  // Lazy load 3 pages of movies + 3 of tv to search over
  if (!state.searchLoaded) {
    results.innerHTML = '<div class="skel-grid">' + '<div class="skeleton"></div>'.repeat(8) + '</div>';
    try {
      const pages = [1, 2, 3];
      const [m, t] = await Promise.all([
        Promise.all(pages.map(p => fetchJSON(API_LATEST('movies', p)).catch(() => ({ result: [] })))),
        Promise.all(pages.map(p => fetchJSON(API_LATEST('tvshows', p)).catch(() => ({ result: [] })))),
      ]);
      state.searchItems = [
        ...m.flatMap(p => (p.result || []).map(x => ({ ...x, kind: 'movie' }))),
        ...t.flatMap(p => (p.result || []).map(x => ({ ...x, kind: 'tv' }))),
      ];
      state.searchLoaded = true;
    } catch (e) {
      results.innerHTML = `<div class="empty">Search index failed: ${e.message}</div>`;
      return;
    }
  }

  const run = () => {
    const q = input.value.trim().toLowerCase();
    if (!q) {
      results.innerHTML = '';
      empty.hidden = true;
      return;
    }
    const hits = state.searchItems.filter(x =>
      String(x.title || '').toLowerCase().includes(q)
    ).slice(0, 60);
    results.innerHTML = '';
    hits.forEach((item, i) => results.appendChild(buildCard(item, {}, i)));
    empty.hidden = hits.length > 0;
  };

  input.oninput = run;
  run();

  $('#search-id-btn').onclick = () => {
    const raw = prompt('Enter IMDB (tt…) or TMDB ID, and optionally :season:episode for TV:\nExamples: tt1300854  |  1399  |  1399:1:1');
    if (!raw) return;
    openById(raw.trim());
  };
}

/* ---------- DETAILS MODAL ---------- */
async function openDetails(item) {
  const modal = $('#modal');
  const body = $('#modal-body');
  modal.hidden = false;
  body.innerHTML = '<div class="skeleton" style="height:220px;width:100%"></div>';
  $('#modal-close').focus();

  const id = item.imdb_id || item.tmdb_id;
  if (!id) {
    body.innerHTML = '<div class="empty">No ID available for this title.</div>';
    return;
  }

  const isMovie = item.kind === 'movie' ||
    (item.embed_url && String(item.embed_url).includes('/movie/'));

  try {
    const info = isMovie
      ? await fetchJSON(API_INFO_MOVIE(id))
      : await fetchJSON(API_INFO_TV(id));

    const title = info.title || item.title || item.show_title || 'Untitled';
    const poster = info.poster || item.poster || '';
    const meta = [info.year, info.imdb_rating ? '\u2605 ' + info.imdb_rating : '', info.quality]
      .filter(Boolean).join(' \u00b7 ');

    const posterHtml = poster
      ? `<img class="modal-poster" src="${poster}" alt="" onerror="this.replaceWith(Object.assign(document.createElement('div'),{className:'modal-poster card-poster'}))" />`
      : `<div class="modal-poster card-poster"></div>`;

    if (isMovie) {
      body.innerHTML = `
        ${posterHtml}
        <div class="modal-info">
          <h3>${escapeHtml(title)}</h3>
          <p>${escapeHtml(meta || 'Movie')}</p>
          <p>IMDB: ${escapeHtml(info.imdb_id || '—')} · TMDB: ${escapeHtml(info.tmdb_id || '—')}</p>
          <button class="btn btn-primary" id="modal-play" tabindex="0">▶ Play Movie</button>
        </div>`;
      $('#modal-play').onclick = () => { modal.hidden = true; openMovie({ ...item, ...info }); };
    } else {
      const seasons = (info.seasons || []).slice().sort((a, b) => a.season - b.season);
      const seasonButtons = seasons.length
        ? seasons.map(s =>
            `<button class="season-btn" data-season="${s.season}" tabindex="0">S${s.season} · ${s.episodes} eps</button>`
          ).join('')
        : '<div class="empty">No seasons listed. Use the picker in the player.</div>';
      body.innerHTML = `
        ${posterHtml}
        <div class="modal-info">
          <h3>${escapeHtml(title)}</h3>
          <p>${escapeHtml(meta || 'TV Show')}</p>
          <p>${info.total_episodes || '?'} episodes · IMDB: ${escapeHtml(info.imdb_id || '—')}</p>
          <button class="btn btn-primary" id="modal-play" tabindex="0">▶ Open Show Picker</button>
          <div class="season-row" id="season-row">${seasonButtons}</div>
        </div>`;
      $('#modal-play').onclick = () => { modal.hidden = true; openTVShow({ ...item, ...info }); };
      $$('#season-row .season-btn').forEach(b => {
        b.onclick = () => {
          modal.hidden = true;
          openTVShow({ ...item, ...info, season: parseInt(b.dataset.season, 10), episode: 1 });
        };
      });
    }
  } catch (e) {
    body.innerHTML = `
      <div class="modal-info">
        <h3>${escapeHtml(item.title || item.show_title || 'Details')}</h3>
        <p>Couldn't load details: ${escapeHtml(e.message || 'unknown error')}</p>
        <button class="btn btn-primary" id="modal-play" tabindex="0">▶ Try to play anyway</button>
      </div>`;
    $('#modal-play').onclick = () => {
      modal.hidden = true;
      if (isMovie) openMovie(item);
      else openTVShow(item);
    };
  }
}

/* ---------- PLAYER ---------- */
let currentPlayer = { kind: null, id: null, season: null, episode: null, meta: null };

function openMovie(item) {
  const id = item.imdb_id || item.tmdb_id;
  if (!id) return toast('No ID');
  const url = EMBED_MOVIE(id);
  currentPlayer = { kind: 'movie', id, season: null, episode: null, meta: item };
  playUrl(url, item.title || 'Movie', item.quality || '', null);
}

function openEpisode(item) {
  // item from latest episodes: has imdb_id, tmdb_id, show_title, season, episode
  const id = item.imdb_id || item.tmdb_id;
  if (!id) return toast('No ID');
  const url = EMBED_TV(id, item.season, item.episode);
  currentPlayer = { kind: 'episode', id, season: item.season, episode: item.episode, meta: item };
  playUrl(url, `${item.show_title || item.title} · S${item.season}E${item.episode}`, item.quality || '', item);
}

function openTVShow(item) {
  const id = item.imdb_id || item.tmdb_id;
  if (!id) return toast('No ID');
  const url = item.season
    ? EMBED_TV(id, item.season, item.episode || 1)
    : EMBED_TV_SHOW(id);
  currentPlayer = { kind: 'tv', id, season: item.season || null, episode: item.episode || null, meta: item };
  playUrl(url, item.title || 'TV Show', item.quality || '', item);
}

function openProgress(item) {
  // item from continue watching
  const id = item.imdb_id || item.tmdb_id;
  if (!id) return toast('No ID');
  let url;
  if (item.kind === 'movie') url = EMBED_MOVIE(id);
  else url = EMBED_TV(id, item.season, item.episode);
  if (item.progress) {
    const sep = url.includes('?') ? '&' : '?';
    url += `${sep}startAt=${Math.floor(item.progress)}`;
  }
  currentPlayer = { kind: item.kind, id, season: item.season, episode: item.episode, meta: item };
  playUrl(url, item.title || 'Continue', item.quality || '', item);
}

function openById(raw) {
  // Accept tt… | tmdb | tt…:season:episode | tmdb:season:episode
  const parts = raw.split(':');
  const id = parts[0].trim();
  const isTV = parts.length >= 2;
  if (isTV) {
    const s = parseInt(parts[1], 10) || 1;
    const e = parseInt(parts[2], 10) || 1;
    const url = EMBED_TV(id, s, e);
    currentPlayer = { kind: 'tv', id, season: s, episode: e, meta: {} };
    playUrl(url, `${id} S${s}E${e}`, '', null);
  } else {
    const url = EMBED_MOVIE(id);
    currentPlayer = { kind: 'movie', id, season: null, episode: null, meta: {} };
    playUrl(url, id, '', null);
  }
}

async function playUrl(url, title, quality, item) {
  // Stop hero timer if running
  if (state.heroTimer) { clearInterval(state.heroTimer); state.heroTimer = null; }

  $('#player-title').textContent = title;
  $('#player-quality').textContent = quality || '';
  $('#player-quality').style.display = quality ? '' : 'none';

  const frame = $('#player-frame');
  frame.src = url;

  // If this is a TV show with seasons, show episode buttons below
  const epRow = $('#player-episodes');
  if (currentPlayer.kind === 'tv' || currentPlayer.kind === 'episode') {
    epRow.hidden = false;
    await renderEpisodePicker();
  } else {
    epRow.hidden = true;
    epRow.innerHTML = '';
  }

  showView('player');

  // Focus the back button so the remote has a starting point
  setTimeout(() => $('#player-back').focus(), 50);

  // Save as "watching" (initial, so it appears in Continue Watching)
  saveProgress({
    id: currentPlayer.id,
    kind: currentPlayer.kind,
    title,
    poster: item?.poster || null,
    quality: quality || null,
    season: currentPlayer.season,
    episode: currentPlayer.episode,
    progress: 0,
    duration: 0,
    updatedAt: Date.now(),
    completed: false,
  });
}

async function renderEpisodePicker() {
  const epRow = $('#player-episodes');
  epRow.innerHTML = '<div class="skeleton" style="height:40px;width:200px"></div>';
  try {
    const id = currentPlayer.id;
    const info = await fetchJSON(API_INFO_TV(id));
    const seasons = (info.seasons || []).slice().sort((a, b) => a.season - b.season);
    if (!seasons.length) { epRow.hidden = true; return; }

    const currentSeason = currentPlayer.season || seasons[0].season;
    const season = seasons.find(s => s.season === currentSeason) || seasons[0];

    epRow.innerHTML = '';
    // Season selector
    const sSel = document.createElement('select');
    sSel.className = 'ep-btn';
    sSel.style.paddingRight = '28px';
    seasons.forEach(s => {
      const o = document.createElement('option');
      o.value = s.season;
      o.textContent = `Season ${s.season}`;
      if (s.season === currentSeason) o.selected = true;
      sSel.appendChild(o);
    });
    sSel.onchange = () => {
      const ns = parseInt(sSel.value, 10);
      const url = EMBED_TV(id, ns, 1);
      currentPlayer.season = ns;
      currentPlayer.episode = 1;
      $('#player-frame').src = url;
      renderEpisodePicker();
    };
    epRow.appendChild(sSel);

    // Episode buttons (first episode up to 20, keeps the row manageable)
    const start = season.first_episode || 1;
    const end = Math.min(season.last_episode || season.episodes || 20, start + 19);
    for (let e = start; e <= end; e++) {
      const b = document.createElement('button');
      b.className = 'ep-btn' + (e === currentPlayer.episode ? ' on' : '');
      b.textContent = `E${e}`;
      b.tabIndex = 0;
      b.onclick = () => {
        currentPlayer.season = season.season;
        currentPlayer.episode = e;
        $('#player-frame').src = EMBED_TV(id, season.season, e);
        $('#player-title').textContent = `${info.title} · S${season.season}E${e}`;
        renderEpisodePicker();
      };
      epRow.appendChild(b);
    }
  } catch {
    epRow.hidden = true;
  }
}

/* ---------- Fullscreen ---------- */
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

/* ---------- Player Event listener (progress save) ---------- */
window.addEventListener('message', (e) => {
  if (!e.data || e.data.type !== 'PLAYER_EVENT') return;
  const d = e.data.data || {};
  const info = d.player_info || {};
  const status = d.player_status;
  const progress = d.player_progress || 0;
  const duration = d.player_duration || 0;

  const id = info.imdb || info.tmdb || currentPlayer.id;
  if (!id) return;

  const key = id;
  const existing = state.progress[key] || {};
  const rec = {
    ...existing,
    id: key,
    kind: info.mediaType === 'tv' ? 'episode' : 'movie',
    title: existing.title || currentPlayer.meta?.title || currentPlayer.meta?.show_title || 'Untitled',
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

/* ---------- Settings UI ---------- */
const ACCENTS = ['#22d3ee', '#ff6090', '#a78bfa', '#34d399', '#fbbf24', '#fb7185', '#60a5fa'];

function renderSettings() {
  const sw = $('#swatches');
  sw.innerHTML = '';
  ACCENTS.forEach(color => {
    const b = document.createElement('button');
    b.className = 'swatch' + (state.accent === color ? ' on' : '');
    b.style.background = color;
    b.tabIndex = 0;
    b.title = color;
    b.onclick = () => { state.accent = color; applyTheme(); renderSettings(); };
    sw.appendChild(b);
  });

  const slider = $('#glass-slider');
  const val = $('#glass-val');
  slider.value = state.glass;
  val.textContent = state.glass;
  slider.oninput = () => {
    state.glass = parseInt(slider.value, 10);
    val.textContent = state.glass;
    applyTheme();
  };

  $('#clear-progress').onclick = () => {
    if (confirm('Clear all Continue Watching progress?')) clearProgress();
  };
}

/* ---------- Wire up ---------- */
function boot() {
  applyTheme();

  // Rail nav
  $$('.rail-item').forEach(r => {
    r.onclick = () => showView(r.dataset.view);
    r.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); r.click(); } };
  });

  // Hero buttons are wired in renderHero.

  // Latest tabs
  $$('#latest-tabs .tab').forEach(t => {
    t.onclick = () => {
      if (state.latest.kind === t.dataset.kind) return;
      state.latest = { kind: t.dataset.kind, page: 0, total: null, items: [], loading: false };
      $('#latest-feed').innerHTML = '';
      renderLatest();
    };
    t.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); t.click(); } };
  });

  // Modal close
  $('#modal-close').onclick = () => { $('#modal').hidden = true; };
  $('#modal').onclick = (e) => { if (e.target.id === 'modal') $('#modal').hidden = true; };

  // Player controls
  $('#player-back').onclick = () => {
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    $('#player-frame').src = 'about:blank';
    showView('home');
  };
  $('#player-fs').onclick = toggleFullscreen;

  // Global keyboard for D-pad navigation
  document.addEventListener('keydown', onKey);

  // Start
  showView('home');
}

/* ---------- Keyboard / D-pad navigation ---------- */
function onKey(e) {
  // Modal takes priority over everything
  if (!$('#modal').hidden) {
    if (e.key === 'Escape' || e.key === 'Backspace') {
      e.preventDefault();
      $('#modal').hidden = true;
      return;
    }
  }
  // Only handle navigation in non-player views; player is inside iframe
  if (e.key === 'Escape' || e.key === 'Backspace' && state.view === 'player') {
    if (state.view === 'player') {
      e.preventDefault();
      $('#player-back').click();
      return;
    }
  }
  if (state.view === 'player') return;   // let iframe handle

  const key = e.key;
  if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(key)) return;
  e.preventDefault();

  const focusables = getFocusableInView();
  if (!focusables.length) return;
  const active = document.activeElement;
  const idx = focusables.indexOf(active);

  if (idx === -1) {
    // Nothing focused: focus first
    focusables[0].focus({ preventScroll: true });
    scrollIntoViewIfNeeded(focusables[0]);
    return;
  }

  let next = idx;
  if (key === 'ArrowRight' || key === 'ArrowDown') next = (idx + 1) % focusables.length;
  if (key === 'ArrowLeft' || key === 'ArrowUp') next = (idx - 1 + focusables.length) % focusables.length;

  const target = focusables[next];
  target.focus({ preventScroll: true });
  scrollIntoViewIfNeeded(target);
}

function getFocusableInView() {
  const view = $(`#view-${state.view}`);
  if (!view) return [];
  // Prefer rail items + view interactives in DOM order
  const railItems = $$('#rail .rail-item');
  const viewEls = Array.from(view.querySelectorAll(
    'button, .card, .feed-item, input, select, [tabindex]:not([tabindex="-1"])'
  )).filter(el => el.offsetParent !== null);
  return [...railItems, ...viewEls];
}

function scrollIntoViewIfNeeded(el) {
  const rect = el.getBoundingClientRect();
  const vh = window.innerHeight;
  if (rect.top < 100) el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  else if (rect.bottom > vh - 40) el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  // For horizontal rows, scroll parent
  let p = el.parentElement;
  while (p) {
    if (p.classList && p.classList.contains('row-scroll')) {
      const pr = p.getBoundingClientRect();
      if (rect.left < pr.left + 40) el.scrollIntoView({ inline: 'start', block: 'nearest', behavior: 'smooth' });
      else if (rect.right > pr.right - 40) el.scrollIntoView({ inline: 'end', block: 'nearest', behavior: 'smooth' });
      break;
    }
    p = p.parentElement;
  }
}

/* ---------- Start ---------- */
boot();