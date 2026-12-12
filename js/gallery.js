/* ============================================================
   XmasDev — gallery.js
   Renders the photo gallery from the edition's gallery feed.

   Configuration (data/editions/<year>.json):
     "gallery": {
       "enabled": true,
       "feedUrl": "https://…/photos",   // https endpoint
       "pollIntervalSeconds": 0,        // seconds between live updates; 0 = off (default)
       "subtitle": { "it": "…", "en": "…" }
     }

   Page:      gallery.html            → active edition
              gallery.html?edition=YY → a specific edition
   Feed:      GET feedUrl?limit=&cursor=          (pages, newest first)
              GET feedUrl?updatedSince=<serverTime> (delta: items + removed)
   ============================================================ */

(function () {
  const PAGE_SIZE = 50;
  const DELTA_PAGE_SIZE = 100;
  const MAX_DELTA_PAGES = 5;
  const DEFAULT_POLL_SECONDS = 0;
  const MIN_POLL_SECONDS = 15;

  const state = {
    feedUrl: null,
    pollMs: 0,
    pollTimer: null,
    polling: false,
    serverTime: null,
    nextCursor: null,
    loadingMore: false,
    items: new Map(), // id → normalized photo
    nodes: new Map(), // id → <li>
    order: [], // sorted photos currently rendered
    lightboxId: null,
  };

  const els = {};

  document.addEventListener('DOMContentLoaded', init);

  /* ---- i18n helpers ---------------------------------------- */
  function ui(key, fallback, vars) {
    let text = (window.I18n && typeof window.I18n.t === 'function') ? window.I18n.t(key, fallback) : fallback;
    if (vars) Object.entries(vars).forEach(([k, v]) => { text = text.replace(`{${k}}`, String(v)); });
    return text;
  }

  function pick(value) {
    return (window.I18n && typeof window.I18n.pick === 'function') ? window.I18n.pick(value) : value;
  }

  /* ---- Boot ------------------------------------------------- */
  async function init() {
    const container = document.getElementById('gallery-container');
    if (!container) return;
    els.container = container;

    showState('loading', ui('gallery.loading', 'Caricamento foto…'));

    const indexUrl = container.dataset.editionsIndex || 'data/editions.json';
    const queryEdition = new URLSearchParams(window.location.search).get('edition');
    const requestedEdition = queryEdition && /^\d{4}$/.test(queryEdition) ? queryEdition : undefined;

    const editionData = typeof loadSiteEditionData === 'function'
      ? await loadSiteEditionData(indexUrl, requestedEdition)
      : null;

    const subtitle = pick(editionData?.gallery?.subtitle);
    const subtitleEl = document.getElementById('gallery-subtitle');
    if (subtitleEl && typeof subtitle === 'string' && subtitle.trim()) subtitleEl.textContent = subtitle.trim();

    state.feedUrl = typeof getGalleryFeedUrl === 'function' ? getGalleryFeedUrl(editionData) : null;
    if (!state.feedUrl) {
      showState('empty', ui('gallery.unavailable', 'La gallery di questa edizione non è ancora disponibile.'));
      return;
    }

    const configuredPoll = Number(editionData?.gallery?.pollIntervalSeconds);
    const pollSeconds = Number.isFinite(configuredPoll) ? configuredPoll : DEFAULT_POLL_SECONDS;
    state.pollMs = pollSeconds > 0 ? Math.max(pollSeconds, MIN_POLL_SECONDS) * 1000 : 0;

    await loadInitial();

    document.addEventListener('visibilitychange', () => {
      if (!document.hidden && state.pollMs) schedulePoll(0);
    });
  }

  /* ---- Feed access ------------------------------------------ */
  async function fetchFeed(params) {
    const url = new URL(state.feedUrl);
    Object.entries(params).forEach(([key, value]) => {
      if (value !== undefined && value !== null && value !== '') url.searchParams.set(key, String(value));
    });

    // cache: 'no-cache' lets the browser revalidate with ETag/If-None-Match on its own,
    // without custom headers (which would trigger a CORS preflight).
    const res = await fetch(url.toString(), {
      cache: 'no-cache',
      credentials: 'omit',
      headers: { Accept: 'application/json' },
    });

    if (res.status === 410) {
      const err = new Error('Feed cursor expired');
      err.code = 'expired';
      throw err;
    }
    if (!res.ok) throw new Error(`HTTP ${res.status}`);

    const payload = await res.json();
    if (!payload || !Array.isArray(payload.items)) throw new Error('Invalid feed payload');

    return {
      items: payload.items.map(normalizePhoto).filter(Boolean),
      removed: Array.isArray(payload.removed) ? payload.removed.filter((id) => typeof id === 'string') : [],
      nextCursor: typeof payload.nextCursor === 'string' && payload.nextCursor ? payload.nextCursor : null,
      serverTime: typeof payload.serverTime === 'string' && !Number.isNaN(Date.parse(payload.serverTime))
        ? payload.serverTime
        : null,
    };
  }

  async function loadInitial() {
    stopPolling();
    try {
      const page = await fetchFeed({ limit: PAGE_SIZE });
      state.items.clear();
      page.items.forEach((photo) => state.items.set(photo.id, photo));
      state.nextCursor = page.nextCursor;
      state.serverTime = page.serverTime;
      render();
      startPolling();
    } catch (err) {
      console.error('Gallery fetch error:', err);
      if (state.items.size) {
        startPolling();
      } else {
        showError();
      }
    }
  }

  async function loadMore() {
    if (!state.nextCursor || state.loadingMore) return;
    state.loadingMore = true;
    updateLoadMore();
    try {
      const page = await fetchFeed({ limit: PAGE_SIZE, cursor: state.nextCursor });
      page.items.forEach((photo) => {
        if (!state.items.has(photo.id)) state.items.set(photo.id, photo);
      });
      state.nextCursor = page.nextCursor;
      render();
    } catch (err) {
      console.error('Gallery load-more error:', err);
    } finally {
      state.loadingMore = false;
      updateLoadMore();
    }
  }

  /* ---- Live updates ----------------------------------------- */
  function startPolling() {
    if (!state.pollMs || !state.serverTime) {
      setLive(false);
      return;
    }
    setLive(true);
    schedulePoll(state.pollMs);
  }

  function stopPolling() {
    clearTimeout(state.pollTimer);
    state.pollTimer = null;
  }

  function schedulePoll(delay) {
    stopPolling();
    if (!state.pollMs) return;
    state.pollTimer = setTimeout(poll, delay);
  }

  async function poll() {
    if (state.polling) return;
    if (document.hidden || !state.serverTime) {
      schedulePoll(state.pollMs);
      return;
    }

    state.polling = true;
    try {
      let page = await fetchFeed({ updatedSince: state.serverTime, limit: DELTA_PAGE_SIZE });
      const nextServerTime = page.serverTime || state.serverTime;
      const changed = [...page.items];
      const removed = [...page.removed];

      for (let i = 1; i < MAX_DELTA_PAGES && page.nextCursor; i++) {
        page = await fetchFeed({ updatedSince: state.serverTime, limit: DELTA_PAGE_SIZE, cursor: page.nextCursor });
        changed.push(...page.items);
        removed.push(...page.removed);
      }

      applyDelta(changed, removed);
      state.serverTime = nextServerTime;
      setLive(true);
    } catch (err) {
      if (err.code === 'expired') {
        state.polling = false;
        await loadInitial();
        return;
      }
      console.error('Gallery poll error:', err);
      setLive(false);
    } finally {
      state.polling = false;
    }
    schedulePoll(state.pollMs);
  }

  function applyDelta(changed, removed) {
    const oldest = state.order[state.order.length - 1];
    let added = 0;

    removed.forEach((id) => state.items.delete(id));

    changed.forEach((photo) => {
      const known = state.items.has(photo.id);
      // Photos older than what is loaded will arrive with "load more": skip them to avoid gaps.
      if (!known && state.nextCursor && oldest && comparePhotos(photo, oldest) > 0) return;
      if (!known) {
        added += 1;
        photo.isNew = true;
      }
      state.items.set(photo.id, photo);
    });

    if (!changed.length && !removed.length) return;
    render();
    if (added) announce(ui('gallery.newPhotos', 'Nuove foto: {n}', { n: added }));
  }

  /* ---- Normalization ---------------------------------------- */
  function safeUrl(value) {
    if (typeof value !== 'string' || !value.trim()) return null;
    try {
      const url = new URL(value.trim());
      return url.protocol === 'https:' ? url.toString() : null;
    } catch {
      return null;
    }
  }

  function normalizeVariant(raw) {
    const url = safeUrl(raw?.url);
    if (!url) return null;
    const width = Number.isInteger(raw.width) && raw.width > 0 ? raw.width : null;
    const height = Number.isInteger(raw.height) && raw.height > 0 ? raw.height : null;
    return { url, width, height };
  }

  function normalizePhoto(raw) {
    if (!raw || typeof raw !== 'object') return null;
    if (typeof raw.id !== 'string' || !raw.id.trim()) return null;
    if (raw.type && raw.type !== 'image') return null;

    const thumbnail = normalizeVariant(raw.images?.thumbnail);
    const medium = normalizeVariant(raw.images?.medium);
    const large = normalizeVariant(raw.images?.large);
    if (!thumbnail && !medium && !large) return null;

    const color = raw.placeholder?.dominantColor;
    const authorName = typeof raw.author?.name === 'string' ? raw.author.name.trim() : '';
    const sourceType = typeof raw.source?.type === 'string' ? raw.source.type : 'other';

    return {
      id: raw.id.trim(),
      thumbnail: thumbnail || medium || large,
      medium,
      large: large || medium || thumbnail,
      color: typeof color === 'string' && /^#[0-9a-fA-F]{6}$/.test(color) ? color : null,
      alt: typeof pick(raw.alt) === 'string' ? pick(raw.alt).trim() : '',
      caption: typeof raw.caption === 'string' ? raw.caption.trim().slice(0, 500) : '',
      author: {
        name: authorName,
        handle: typeof raw.author?.handle === 'string' ? raw.author.handle.trim() : '',
        url: safeUrl(raw.author?.profileUrl),
      },
      source: {
        type: sourceType,
        name: typeof raw.source?.name === 'string' ? raw.source.name.trim() : '',
        url: safeUrl(raw.source?.url),
      },
      featured: raw.featured === true,
      publishedAt: Date.parse(raw.publishedAt) || 0,
      version: typeof raw.updatedAt === 'string' ? raw.updatedAt : '',
      isNew: false,
    };
  }

  /* Newest first; ties broken by id (descending) for a stable order. */
  function comparePhotos(a, b) {
    if (a.publishedAt !== b.publishedAt) return b.publishedAt - a.publishedAt;
    return a.id < b.id ? 1 : a.id > b.id ? -1 : 0;
  }

  /* ---- Rendering -------------------------------------------- */
  function buildLayout() {
    els.container.replaceChildren();

    const toolbar = document.createElement('div');
    toolbar.className = 'gallery-toolbar';

    els.live = document.createElement('span');
    els.live.className = 'gallery-live';
    els.live.hidden = true;
    els.live.textContent = ui('gallery.live', 'Live · si aggiorna automaticamente');
    toolbar.appendChild(els.live);

    els.status = document.createElement('p');
    els.status.className = 'visually-hidden';
    els.status.setAttribute('role', 'status');
    els.status.setAttribute('aria-live', 'polite');
    toolbar.appendChild(els.status);

    els.grid = document.createElement('ul');
    els.grid.className = 'gallery-grid';
    els.grid.setAttribute('role', 'list');
    els.grid.setAttribute('aria-label', ui('gallery.listLabel', 'Galleria fotografica'));

    els.message = document.createElement('div');
    els.message.hidden = true;

    els.more = document.createElement('div');
    els.more.className = 'text-center mt-3';
    els.moreBtn = document.createElement('button');
    els.moreBtn.type = 'button';
    els.moreBtn.className = 'btn btn--outline';
    els.moreBtn.textContent = ui('gallery.loadMore', 'Carica altre foto');
    els.moreBtn.addEventListener('click', loadMore);
    els.more.appendChild(els.moreBtn);
    els.more.hidden = true;

    els.container.append(toolbar, els.grid, els.message, els.more);
  }

  function render() {
    if (!els.grid) buildLayout();

    const sorted = [...state.items.values()].sort(comparePhotos);

    for (const [id, node] of state.nodes) {
      if (!state.items.has(id)) {
        node.remove();
        state.nodes.delete(id);
      }
    }

    sorted.forEach((photo, index) => {
      let node = state.nodes.get(photo.id);
      if (!node || node.dataset.version !== photo.version) {
        const fresh = buildItem(photo);
        if (node) node.replaceWith(fresh);
        node = fresh;
        state.nodes.set(photo.id, node);
      }
      const current = els.grid.children[index];
      if (current !== node) els.grid.insertBefore(node, current || null);
      photo.isNew = false;
    });

    state.order = sorted;

    els.grid.hidden = !sorted.length;
    els.message.hidden = Boolean(sorted.length);
    if (!sorted.length) {
      els.message.className = 'state-empty';
      els.message.textContent = ui('gallery.empty', 'Le foto arriveranno presto: questa pagina si aggiorna da sola.');
    }
    updateLoadMore();

    if (state.lightboxId) {
      if (state.items.has(state.lightboxId)) updateLightbox();
      else closeLightbox();
    }
  }

  function buildItem(photo) {
    const li = document.createElement('li');
    li.className = 'gallery-item';
    if (photo.featured) li.classList.add('gallery-item--featured');
    if (photo.isNew) li.classList.add('gallery-item--new');
    li.dataset.version = photo.version;

    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'gallery-item__btn';
    if (photo.color) button.style.backgroundColor = photo.color;
    button.setAttribute('aria-label', `${ui('gallery.open', 'Apri la foto')}: ${describe(photo)}`);
    button.addEventListener('click', () => openLightbox(photo.id));

    const img = document.createElement('img');
    img.className = 'gallery-item__img';
    img.loading = 'lazy';
    img.decoding = 'async';
    img.alt = '';
    img.src = photo.thumbnail.url;
    if (photo.thumbnail.width && photo.thumbnail.height) {
      img.width = photo.thumbnail.width;
      img.height = photo.thumbnail.height;
    }
    const srcset = buildSrcset([photo.thumbnail, photo.medium]);
    if (srcset) {
      img.srcset = srcset;
      img.sizes = photo.featured
        ? '(max-width: 640px) 100vw, (max-width: 1200px) 50vw, 600px'
        : '(max-width: 640px) 50vw, (max-width: 1200px) 25vw, 300px';
    }
    img.addEventListener('error', () => li.remove(), { once: true });
    button.appendChild(img);

    if (photo.author.name) {
      const credit = document.createElement('span');
      credit.className = 'gallery-item__credit';
      credit.setAttribute('aria-hidden', 'true');
      credit.textContent = `📷 ${photo.author.name}`;
      button.appendChild(credit);
    }

    li.appendChild(button);
    return li;
  }

  function buildSrcset(variants) {
    const seen = new Set();
    const parts = variants
      .filter((v) => v && v.width && !seen.has(v.width) && seen.add(v.width))
      .map((v) => `${v.url} ${v.width}w`);
    return parts.length > 1 ? parts.join(', ') : '';
  }

  function describe(photo) {
    if (photo.alt) return photo.alt;
    if (photo.author.name) return `${ui('gallery.photoBy', 'Foto di')} ${photo.author.name}`;
    return ui('gallery.listLabel', 'Galleria fotografica');
  }

  function updateLoadMore() {
    if (!els.more) return;
    els.more.hidden = !state.nextCursor || !state.order.length;
    els.moreBtn.disabled = state.loadingMore;
  }

  function setLive(on) {
    if (els.live) els.live.hidden = !on;
  }

  function announce(text) {
    if (!els.status) return;
    els.status.textContent = '';
    requestAnimationFrame(() => { els.status.textContent = text; });
  }

  function showState(kind, text) {
    const box = document.createElement('div');
    box.className = `state-${kind}`;
    if (kind === 'loading') {
      const spinner = document.createElement('div');
      spinner.className = 'spinner';
      box.appendChild(spinner);
    }
    const p = document.createElement('p');
    p.textContent = text;
    box.appendChild(p);
    els.container.replaceChildren(box);
    els.grid = null;
  }

  function showError() {
    showState('error', `⚠️ ${ui('gallery.error', 'Impossibile caricare le foto in questo momento.')}`);
    const retry = document.createElement('button');
    retry.type = 'button';
    retry.className = 'btn btn--outline mt-3';
    retry.textContent = ui('gallery.retry', 'Riprova');
    retry.addEventListener('click', async () => {
      showState('loading', ui('gallery.loading', 'Caricamento foto…'));
      await loadInitial();
    });
    els.container.firstChild.appendChild(retry);
  }

  /* ---- Lightbox --------------------------------------------- */
  function ensureLightbox() {
    if (els.dialog) return els.dialog;

    const dialog = document.createElement('dialog');
    dialog.className = 'gallery-lightbox';
    dialog.setAttribute('aria-label', ui('gallery.listLabel', 'Galleria fotografica'));

    const close = document.createElement('button');
    close.type = 'button';
    close.className = 'gallery-lightbox__close';
    close.setAttribute('aria-label', ui('gallery.close', 'Chiudi'));
    close.textContent = '×';
    close.addEventListener('click', closeLightbox);

    const prev = document.createElement('button');
    prev.type = 'button';
    prev.className = 'gallery-lightbox__nav gallery-lightbox__nav--prev';
    prev.setAttribute('aria-label', ui('gallery.prev', 'Foto precedente'));
    prev.textContent = '‹';
    prev.addEventListener('click', () => stepLightbox(-1));

    const next = document.createElement('button');
    next.type = 'button';
    next.className = 'gallery-lightbox__nav gallery-lightbox__nav--next';
    next.setAttribute('aria-label', ui('gallery.next', 'Foto successiva'));
    next.textContent = '›';
    next.addEventListener('click', () => stepLightbox(1));

    const figure = document.createElement('figure');
    figure.className = 'gallery-lightbox__figure';
    const img = document.createElement('img');
    img.className = 'gallery-lightbox__img';
    const caption = document.createElement('figcaption');
    caption.className = 'gallery-lightbox__caption';
    figure.append(img, caption);

    dialog.append(figure, prev, next, close);

    dialog.addEventListener('close', () => {
      const id = state.lightboxId;
      state.lightboxId = null;
      const node = id && state.nodes.get(id);
      node?.querySelector('button')?.focus();
    });
    dialog.addEventListener('click', (event) => {
      if (event.target === dialog) closeLightbox();
    });
    dialog.addEventListener('keydown', (event) => {
      if (event.key === 'ArrowLeft') stepLightbox(-1);
      if (event.key === 'ArrowRight') stepLightbox(1);
    });

    let touchStartX = null;
    figure.addEventListener('touchstart', (e) => { touchStartX = e.touches[0].clientX; }, { passive: true });
    figure.addEventListener('touchend', (e) => {
      if (touchStartX === null) return;
      const dx = e.changedTouches[0].clientX - touchStartX;
      touchStartX = null;
      if (Math.abs(dx) > 50) stepLightbox(dx < 0 ? 1 : -1);
    });

    document.body.appendChild(dialog);
    Object.assign(els, { dialog, lbImg: img, lbCaption: caption, lbPrev: prev, lbNext: next });
    return dialog;
  }

  function openLightbox(id) {
    const dialog = ensureLightbox();
    state.lightboxId = id;
    updateLightbox();
    if (!dialog.open) dialog.showModal();
  }

  function closeLightbox() {
    if (els.dialog?.open) els.dialog.close();
    else state.lightboxId = null;
  }

  function stepLightbox(delta) {
    const index = state.order.findIndex((p) => p.id === state.lightboxId);
    if (index === -1) return;
    const target = state.order[index + delta];
    if (!target) return;
    state.lightboxId = target.id;
    updateLightbox();
    // Approaching the end of what is loaded: fetch the next page in the background.
    if (delta > 0 && index + delta >= state.order.length - 3) loadMore();
  }

  function updateLightbox() {
    const index = state.order.findIndex((p) => p.id === state.lightboxId);
    const photo = state.order[index];
    if (!photo) return;

    const full = photo.large;
    els.lbImg.removeAttribute('srcset');
    els.lbImg.src = full.url;
    const srcset = buildSrcset([photo.medium, photo.large]);
    if (srcset) {
      els.lbImg.srcset = srcset;
      els.lbImg.sizes = '100vw';
    }
    els.lbImg.alt = describe(photo);

    const caption = els.lbCaption;
    caption.replaceChildren();

    if (photo.caption) {
      const text = document.createElement('p');
      text.className = 'gallery-lightbox__text';
      text.textContent = photo.caption;
      caption.appendChild(text);
    }

    const meta = document.createElement('p');
    meta.className = 'gallery-lightbox__meta';

    if (photo.author.name) {
      const author = photo.author.url ? document.createElement('a') : document.createElement('span');
      author.textContent = `📷 ${photo.author.name}${photo.author.handle ? ` (${photo.author.handle})` : ''}`;
      if (photo.author.url) {
        author.href = photo.author.url;
        author.target = '_blank';
        author.rel = 'noopener noreferrer';
      }
      meta.appendChild(author);
    }

    if (photo.source.url) {
      const source = document.createElement('a');
      source.href = photo.source.url;
      source.target = '_blank';
      source.rel = 'noopener noreferrer';
      source.textContent = `${ui('gallery.viewOriginal', 'Vedi il post originale')}${photo.source.name ? ` (${photo.source.name})` : ''} ↗`;
      meta.appendChild(source);
    }

    const counter = document.createElement('span');
    counter.className = 'gallery-lightbox__counter';
    counter.textContent = ui('gallery.counter', '{i} di {n}', { i: index + 1, n: state.order.length });
    meta.appendChild(counter);

    caption.appendChild(meta);

    els.lbPrev.disabled = index <= 0;
    els.lbNext.disabled = index >= state.order.length - 1;
  }
})();
