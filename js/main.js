/* ============================================================
   XmasDev — main.js  (shared across all pages)
   ============================================================ */

document.addEventListener('DOMContentLoaded', () => {
  initNavbar();
  initSnowflakes();
  highlightActiveNav();
  initCfpBanner();
  initHomepageSponsors();
  initLocationSection();
  initRegistrationCtas();
  initFooterCommunities();
  initSiteNavigation();
});

/* ---- i18n helpers ----------------------------------------- */
function tr(value) {
  return (window.I18n && typeof window.I18n.pick === 'function')
    ? window.I18n.pick(value)
    : value;
}

function i18nLocale() {
  return (window.I18n && window.I18n.lang === 'en') ? 'en-GB' : 'it-IT';
}

function uiText(key, fallback) {
  return (window.I18n && typeof window.I18n.t === 'function')
    ? window.I18n.t(key, fallback)
    : fallback;
}

/* ---- Responsive hamburger menu ----------------------------- */
function initNavbar() {
  const hamburger = document.getElementById('navbar-hamburger');
  const links = document.getElementById('navbar-links');
  if (!hamburger || !links) return;

  hamburger.addEventListener('click', () => {
    const isOpen = links.classList.toggle('open');
    hamburger.setAttribute('aria-expanded', isOpen);
  });

  // Delegated so links injected later (e.g. the gallery entry) also close the menu.
  links.addEventListener('click', (event) => {
    if (!event.target.closest('a')) return;
    links.classList.remove('open');
    hamburger.setAttribute('aria-expanded', 'false');
  });
}

/* ---- Event phase & gallery config (shared) ----------------- */

/* End of the event: explicit eventEnd if valid, otherwise the end of eventDate (Rome time). */
function getEditionEnd(editionData) {
  const explicit = new Date(editionData?.eventEnd || '');
  if (!Number.isNaN(explicit.getTime())) return explicit;

  const day = typeof editionData?.eventDate === 'string' ? editionData.eventDate.trim() : '';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return null;
  const fallback = new Date(`${day}T23:59:59+01:00`);
  return Number.isNaN(fallback.getTime()) ? null : fallback;
}

function isEditionOver(editionData) {
  const end = getEditionEnd(editionData);
  return Boolean(end) && Date.now() > end.getTime();
}

/* Returns the gallery feed URL when the edition's gallery is enabled and points to an https endpoint. */
function getGalleryFeedUrl(editionData) {
  const gallery = editionData?.gallery;
  if (!gallery || gallery.enabled !== true || typeof gallery.feedUrl !== 'string') return null;
  try {
    const url = new URL(gallery.feedUrl.trim());
    const isLocal = url.hostname === 'localhost' || url.hostname === '127.0.0.1';
    if (url.protocol !== 'https:' && !(isLocal && url.protocol === 'http:')) return null;
    return url.toString();
  } catch {
    return null;
  }
}

/* ---- Site navigation: gallery link + post-event cleanup (all pages) ---- */
async function initSiteNavigation() {
  const editionData = await loadSiteEditionData('data/editions.json');
  if (!editionData) return;

  const galleryEnabled = Boolean(getGalleryFeedUrl(editionData));
  const ended = isEditionOver(editionData);
  const currentPage = location.pathname.split('/').pop() || 'index.html';

  const navLinks = document.getElementById('navbar-links');
  const navCta = navLinks?.querySelector('.navbar__cta');

  if (galleryEnabled && navLinks && !navLinks.querySelector('[data-nav-gallery]')) {
    const li = document.createElement('li');
    const a = document.createElement('a');
    a.href = 'gallery.html';
    a.dataset.navGallery = 'true';
    a.textContent = uiText('nav.gallery', 'Foto');
    if (currentPage === 'gallery.html') {
      a.classList.add('active');
      a.setAttribute('aria-current', 'page');
    }
    li.appendChild(a);
    const ctaItem = navCta?.closest('li');
    const langItem = navLinks.querySelector('.navbar__lang');
    navLinks.insertBefore(li, ctaItem || langItem || null);
  }

  const footerPages = document.querySelector('.footer .footer__col ul');
  if (galleryEnabled && footerPages && !footerPages.querySelector('[data-footer-gallery]')) {
    const li = document.createElement('li');
    const a = document.createElement('a');
    a.href = 'gallery.html';
    a.dataset.footerGallery = 'true';
    a.textContent = uiText('nav.gallery', 'Foto');
    li.appendChild(a);
    footerPages.appendChild(li);
  }

  if (ended) {
    // Registration is over: drop every link that leads to the (now closed) sign-up.
    navCta?.closest('li')?.remove();
    document.querySelectorAll('.footer a[href$="#tickets"]').forEach((a) => a.closest('li')?.remove());
  }
}

/* ---- Highlight current page in nav ------------------------- */
function highlightActiveNav() {
  const currentPage = location.pathname.split('/').pop() || 'index.html';
  document.querySelectorAll('.navbar__links a').forEach((a) => {
    const href = a.getAttribute('href');
    if (href === currentPage || (currentPage === '' && href === 'index.html')) {
      a.classList.add('active');
    }
  });
}

/* ---- Animated snowflakes (hero section only) --------------- */
function initSnowflakes() {
  const container = document.querySelector('.snowflakes');
  if (!container) return;

  const symbols = ['❄', '❅', '❆', '✦', '✧'];
  const count = 18;

  for (let i = 0; i < count; i++) {
    const el = document.createElement('span');
    el.className = 'snowflake';
    el.textContent = symbols[Math.floor(Math.random() * symbols.length)];
    el.style.left = `${Math.random() * 100}%`;
    el.style.fontSize = `${0.6 + Math.random() * 1}rem`;
    el.style.animationDuration = `${6 + Math.random() * 10}s`;
    el.style.animationDelay = `-${Math.random() * 12}s`;
    el.style.opacity = `${0.05 + Math.random() * 0.2}`;
    container.appendChild(el);
  }
}

/* ---- CFP banner (homepage only) --------------------------- */
async function initCfpBanner() {
  const cfpSection = document.getElementById('cfp');
  if (!cfpSection) return;

  const configUrl = cfpSection.dataset.cfpConfig || 'data/editions.json';
  const requestedEdition = cfpSection.dataset.edition;

  const cfpData = await loadCfpFromEditions(configUrl, requestedEdition);

  const title = cfpData?.title || cfpSection.dataset.cfpTitle;
  const closeRaw = cfpData?.close || cfpSection.dataset.cfpClose;
  const linkRaw = cfpData?.link || cfpSection.dataset.cfpLink;
  const enabled = cfpData?.enabled;

  if (enabled === false) {
    cfpSection.hidden = true;
    return;
  }

  if (!title || !closeRaw || !linkRaw) {
    cfpSection.hidden = true;
    return;
  }

  const closeDate = new Date(closeRaw);
  if (Number.isNaN(closeDate.getTime()) || Date.now() > closeDate.getTime()) {
    cfpSection.hidden = true;
    return;
  }

  let link;
  try {
    link = new URL(linkRaw);
  } catch {
    cfpSection.hidden = true;
    return;
  }

  const titleEl = document.getElementById('cfp-title');
  const deadlineEl = document.getElementById('cfp-deadline');
  const linkEl = document.getElementById('cfp-link');

  if (!titleEl || !deadlineEl || !linkEl) {
    cfpSection.hidden = true;
    return;
  }

  titleEl.textContent = title;
  deadlineEl.textContent = closeDate.toLocaleString(i18nLocale(), {
    day: '2-digit',
    month: 'long',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
  linkEl.href = link.toString();

  cfpSection.hidden = false;
}

/* ---- Homepage current sponsors ---------------------------- */
async function initHomepageSponsors() {
  const section = document.getElementById('home-sponsors');
  const container = document.getElementById('home-sponsors-container');
  const titleEl = document.getElementById('home-sponsors-title');
  const descriptionEl = document.getElementById('home-sponsors-description');
  const ctaEl = document.getElementById('home-sponsors-cta');
  if (!section || !container) return;

  const configUrl = section.dataset.editionsIndex || 'data/editions.json';
  const requestedEdition = section.dataset.edition;

  const editionData = await loadSiteEditionData(configUrl, requestedEdition);
  const homepageContent = editionData?.sponsors?.homepageContent || {};
  const tiers = (editionData?.sponsors?.tiers || []).slice().sort(sortSponsorTiersByPriority);

  if (titleEl && homepageContent.title) {
    titleEl.textContent = tr(homepageContent.title);
  }

  if (descriptionEl && homepageContent.description) {
    descriptionEl.textContent = tr(homepageContent.description);
  }

  if (ctaEl && homepageContent.ctaLabel) {
    ctaEl.textContent = tr(homepageContent.ctaLabel);
  }

  if (ctaEl && homepageContent.ctaHref) {
    ctaEl.href = homepageContent.ctaHref;
  }

  if (homepageContent.listAriaLabel) {
    container.setAttribute('aria-label', tr(homepageContent.listAriaLabel));
  }

  if (!tiers.length) {
    section.hidden = true;
    return;
  }

  container.innerHTML = '';

  tiers.forEach((tier) => {
    if (!tier.sponsors || !tier.sponsors.length) return;

    const tierSection = document.createElement('div');
    tierSection.className = `sponsor-tier sponsor-tier--${(tier.name || '').toLowerCase()} home-sponsor-tier`;

    const label = document.createElement('div');
    label.className = 'sponsor-tier__label';
    const h3 = document.createElement('h3');
    h3.textContent = tier.name;
    label.appendChild(h3);
    tierSection.appendChild(label);

    const grid = document.createElement('div');
    grid.className = 'sponsor-tier__grid';

    (tier.sponsors || []).forEach((sponsor) => {
      grid.appendChild(buildHomepageSponsorCard(sponsor, tier.name));
    });

    tierSection.appendChild(grid);
    container.appendChild(tierSection);
  });

  if (!container.childElementCount) {
    section.hidden = true;
    return;
  }

  section.hidden = false;
}

/* ---- Location section (homepage) -------------------------- */
async function initLocationSection() {
  const section = document.getElementById('location');
  if (!section) return;

  const configUrl = section.dataset.editionsIndex || 'data/editions.json';
  const requestedEdition = section.dataset.edition;
  const editionData = await loadSiteEditionData(configUrl, requestedEdition);
  const logistics = editionData?.logistics;

  if (!logistics) return;

  const titleEl = document.getElementById('location-title');
  const descriptionEl = document.getElementById('location-description');
  const cityEl = document.getElementById('location-city');
  const addressLabelEl = document.getElementById('location-address-label');
  const addressEl = document.getElementById('location-address');
  const transportLabelEl = document.getElementById('location-transport-label');
  const transportEl = document.getElementById('location-transport');
  const mapEmbedEl = document.getElementById('location-map-embed');
  const mapFallbackEl = document.getElementById('location-map-fallback');
  const mapFallbackTextEl = document.getElementById('location-map-fallback-text');
  const mapLinkEl = document.getElementById('location-map-link');

  if (titleEl && logistics.sectionTitle) titleEl.textContent = tr(logistics.sectionTitle);
  if (descriptionEl && logistics.sectionDescription) descriptionEl.textContent = tr(logistics.sectionDescription);
  if (cityEl && logistics.city) cityEl.textContent = `📍 ${tr(logistics.city)}`;
  if (addressLabelEl && logistics.addressLabel) addressLabelEl.textContent = tr(logistics.addressLabel);
  if (addressEl && logistics.address) addressEl.textContent = tr(logistics.address);
  if (transportLabelEl && logistics.transportLabel) transportLabelEl.textContent = tr(logistics.transportLabel);
  if (transportEl && logistics.transport) transportEl.textContent = tr(logistics.transport);

  const map = logistics?.map || {};
  const osmUrls = buildOpenStreetMapUrls(map.coordinates, map.zoom);
  const translatedAddress = tr(logistics.address);
  const addressQuery = typeof translatedAddress === 'string' ? translatedAddress.trim() : '';
  const embedUrl = osmUrls?.embedUrl || normalizeHttpUrl(map.embedUrl);
  const linkUrl = osmUrls?.linkUrl
    || normalizeHttpUrl(map.linkUrl)
    || (addressQuery ? `https://www.openstreetmap.org/search?query=${encodeURIComponent(addressQuery)}` : null);
  const fallbackText = tr(map.fallbackText);

  if (mapFallbackTextEl && fallbackText) mapFallbackTextEl.textContent = fallbackText;
  if (mapEmbedEl && map.ariaLabel) mapEmbedEl.setAttribute('title', tr(map.ariaLabel));

  if (mapEmbedEl) {
    if (embedUrl) {
      mapEmbedEl.src = embedUrl;
      mapEmbedEl.style.display = 'block';
      if (mapFallbackEl) mapFallbackEl.style.display = 'none';
    } else {
      mapEmbedEl.removeAttribute('src');
      mapEmbedEl.style.display = 'none';
      if (mapFallbackEl) mapFallbackEl.style.display = 'block';
    }
  }

  if (mapLinkEl) {
    if (linkUrl) {
      mapLinkEl.href = linkUrl;
      mapLinkEl.textContent = tr(map.linkLabel) || 'Apri la mappa';
      mapLinkEl.style.display = 'inline-flex';
    } else {
      mapLinkEl.removeAttribute('href');
      mapLinkEl.style.display = 'none';
    }
  }
}

/* ---- Registration CTAs (homepage) ------------------------- */
async function initRegistrationCtas() {
  const ctas = Array.from(document.querySelectorAll('[data-registration-cta="true"]'));
  if (!ctas.length) return;

  const ticketsTitleEl = document.getElementById('tickets-title');
  const ticketsDescriptionEl = document.getElementById('tickets-description');

  const configUrl = ctas[0].dataset.editionsIndex || 'data/editions.json';
  const requestedEdition = ctas[0].dataset.edition;
  const editionData = await loadSiteEditionData(configUrl, requestedEdition);

  if (isEditionOver(editionData)) {
    renderRegistrationEnded(ctas, editionData, ticketsTitleEl, ticketsDescriptionEl);
    return;
  }

  const registration = editionData?.registration || {};
  const registrationUrl = normalizeHttpUrl(registration.url);
  const registrationEnabled = registration.enabled === true && Boolean(registrationUrl);
  const closedMessage = tr(registration.closedMessage) || uiText('registration.closedMessage', 'La registrazione non è ancora aperta.');
  const closedCtaLabel = tr(registration.closedCtaLabel) || uiText('registration.closedCta', 'Registrazione non ancora aperta');
  if (ticketsTitleEl) {
    ticketsTitleEl.textContent = registrationEnabled
      ? (tr(registration.openSectionTitle) || uiText('registration.openTitle', 'Prenota il tuo posto 🎁'))
      : (tr(registration.closedSectionTitle) || uiText('registration.closedTitle', 'Registrazione prossimamente disponibile'));
  }

  if (ticketsDescriptionEl) {
    ticketsDescriptionEl.textContent = registrationEnabled
      ? (tr(registration.openSectionDescription) || uiText('registration.openDesc', "I posti sono limitati. Registrati ora per assicurarti un posto alla conferenza più cool dell'anno!"))
      : (tr(registration.closedSectionDescription) || uiText('registration.closedDesc', 'Le iscrizioni non sono ancora aperte. Ti aggiorneremo appena sarà possibile registrarsi.'));
  }

  const embedded = registrationEnabled
    ? await embedEventbriteCheckout(registration.eventbriteEventId)
    : false;

  ctas.forEach((cta) => {
    const messageTargetId = cta.dataset.registrationMessageTarget;
    const messageEl = messageTargetId ? document.getElementById(messageTargetId) : null;

    cta.textContent = registrationEnabled
      ? (tr(registration.openCtaLabel) || cta.textContent)
      : closedCtaLabel;

    if (registrationEnabled) {
      // Con il checkout incorporato i CTA puntano alla sezione; quello dentro la sezione diventa superfluo.
      cta.href = embedded ? '#tickets' : registrationUrl;
      if (!embedded) {
        cta.target = '_blank';
        cta.rel = 'noopener noreferrer';
      }
      cta.hidden = embedded && Boolean(cta.closest('#tickets'));
      cta.removeAttribute('aria-disabled');
      cta.removeAttribute('title');
      cta.classList.remove('btn--disabled');
      cta.removeAttribute('tabindex');

      if (messageEl) {
        messageEl.hidden = true;
        messageEl.textContent = '';
      }
      return;
    }

    cta.removeAttribute('href');
    cta.setAttribute('aria-disabled', 'true');
    cta.setAttribute('title', closedMessage);
    cta.classList.add('btn--disabled');
    cta.setAttribute('tabindex', '-1');

    if (messageEl) {
      messageEl.hidden = false;
      messageEl.textContent = closedMessage;
    }
  });
}

/* After the event: thank-you message instead of sign-up, CTAs point to the gallery (or disappear). */
function renderRegistrationEnded(ctas, editionData, titleEl, descriptionEl) {
  const registration = editionData?.registration || {};
  const galleryEnabled = Boolean(getGalleryFeedUrl(editionData));

  if (titleEl) {
    titleEl.textContent = tr(registration.endedSectionTitle) || uiText('registration.endedTitle', 'Grazie a tutti! 🎄');
  }
  if (descriptionEl) {
    descriptionEl.textContent = tr(registration.endedSectionDescription)
      || uiText('registration.endedDesc', "L'evento si è concluso. Grazie a speaker, sponsor e partecipanti: ci vediamo alla prossima edizione!");
  }

  const checkout = document.getElementById('eventbrite-checkout');
  if (checkout) checkout.hidden = true;

  ctas.forEach((cta) => {
    const messageTargetId = cta.dataset.registrationMessageTarget;
    const messageEl = messageTargetId ? document.getElementById(messageTargetId) : null;
    if (messageEl) {
      messageEl.hidden = true;
      messageEl.textContent = '';
    }

    cta.classList.remove('btn--disabled');
    cta.removeAttribute('aria-disabled');
    cta.removeAttribute('title');
    cta.removeAttribute('tabindex');
    cta.removeAttribute('target');
    cta.removeAttribute('rel');
    cta.removeAttribute('aria-label');

    if (!galleryEnabled) {
      cta.hidden = true;
      return;
    }

    cta.hidden = false;
    cta.href = 'gallery.html';
    cta.textContent = tr(registration.endedCtaLabel) || uiText('registration.endedCta', 'Guarda le foto 📸');
  });
}

/* Embeds the Eventbrite checkout widget; resolves to false if it cannot be loaded. */
async function embedEventbriteCheckout(eventId) {
  const container = document.getElementById('eventbrite-checkout');
  const id = typeof eventId === 'string' || typeof eventId === 'number' ? String(eventId).trim() : '';
  if (!container || !/^\d+$/.test(id) || window.location.protocol !== 'https:') return false;

  try {
    if (!window.EBWidgets) {
      await new Promise((resolve, reject) => {
        const script = document.createElement('script');
        script.src = 'https://www.eventbrite.com/static/widgets/eb_widgets.js';
        script.async = true;
        script.onload = resolve;
        script.onerror = reject;
        document.head.appendChild(script);
      });
    }
    if (!window.EBWidgets || typeof window.EBWidgets.createWidget !== 'function') return false;

    container.hidden = false;
    window.EBWidgets.createWidget({
      widgetType: 'checkout',
      eventId: id,
      iframeContainerId: container.id,
      iframeContainerHeight: 650,
    });
    return true;
  } catch {
    container.hidden = true;
    return false;
  }
}

/* ---- Footer communities (all pages) ----------------------- */
async function initFooterCommunities() {
  const footer = document.querySelector('.footer');
  if (!footer) return;

  const configUrl = footer.dataset.editionsIndex || 'data/editions.json';
  const requestedEdition = footer.dataset.edition;
  const editionData = await loadSiteEditionData(configUrl, requestedEdition);

  const organizing = (editionData?.communities?.organizing || []).filter((c) => c && c.name);
  const supporting = (editionData?.communities?.supporting || []).filter((c) => c && c.name);
  if (!organizing.length && !supporting.length) return;

  const bottom = footer.querySelector('.footer__bottom');

  const buildStrip = (communities, variant, headingKey, headingFallback) => {
    const strip = document.createElement('div');
    strip.className = variant ? `footer__communities footer__communities--${variant}` : 'footer__communities';

    const heading = document.createElement('h4');
    heading.textContent = uiText(headingKey, headingFallback);
    strip.appendChild(heading);

    const list = document.createElement('div');
    list.className = 'footer__communities-list';

    shuffleArray(communities.slice()).forEach((community) => {
      list.appendChild(buildFooterCommunity(community));
    });

    strip.appendChild(list);
    return strip;
  };

  if (organizing.length) {
    const strip = buildStrip(organizing, null, 'footer.organizedBy', 'Organizzato dalle community');
    if (bottom) footer.insertBefore(strip, bottom);
    else footer.appendChild(strip);
  }

  if (supporting.length) {
    const strip = buildStrip(supporting, 'supporting', 'footer.supportedBy', 'Con il supporto delle community');
    if (bottom) footer.insertBefore(strip, bottom);
    else footer.appendChild(strip);
  }
}

function buildFooterCommunity(community) {
  const link = document.createElement('a');
  link.className = 'footer__community';
  link.href = normalizeHttpUrl(community.url) || '#';
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  link.title = community.name;
  link.setAttribute('aria-label', `${community.name} (${uiText('sponsors.newTab', 'si apre in una nuova scheda')})`);

  if (typeof community.background === 'string' && /^#[0-9a-fA-F]{3,8}$/.test(community.background.trim())) {
    link.style.background = community.background.trim();
  }

  if (community.logo) {
    const img = document.createElement('img');
    img.src = community.logo;
    img.alt = community.name;
    img.loading = 'lazy';
    if (typeof community.logoMaxWidth === 'string' && /^\d+(px|rem|em|%)$/.test(community.logoMaxWidth.trim())) {
      img.style.maxWidth = community.logoMaxWidth.trim();
    }
    img.addEventListener('error', () => {
      const name = document.createElement('span');
      name.className = 'footer__community-name';
      name.textContent = community.name;
      link.replaceChildren(name);
    });
    link.appendChild(img);
  } else {
    const name = document.createElement('span');
    name.className = 'footer__community-name';
    name.textContent = community.name;
    link.appendChild(name);
  }

  return link;
}

/* ---- Shuffle helper (Fisher–Yates) ------------------------ */
function shuffleArray(array) {
  for (let i = array.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [array[i], array[j]] = [array[j], array[i]];
  }
  return array;
}

/* Builds keyless OpenStreetMap embed/link URLs from { lat, lon } coordinates. */
function buildOpenStreetMapUrls(coordinates, zoomValue) {
  const toNumber = (v) => (typeof v === 'number' || (typeof v === 'string' && v.trim() !== '')) ? Number(v) : NaN;
  const lat = toNumber(coordinates?.lat);
  const lon = toNumber(coordinates?.lon);
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;

  const parsedZoom = toNumber(zoomValue);
  const zoom = Number.isInteger(parsedZoom) && parsedZoom >= 1 && parsedZoom <= 19 ? parsedZoom : 16;
  const delta = 0.01 * Math.pow(2, 16 - zoom);
  const clamp = (v, limit) => Math.min(limit, Math.max(-limit, v));
  const bbox = [clamp(lon - delta, 180), clamp(lat - delta, 90), clamp(lon + delta, 180), clamp(lat + delta, 90)].join(',');

  const embed = new URL('https://www.openstreetmap.org/export/embed.html');
  embed.searchParams.set('bbox', bbox);
  embed.searchParams.set('layer', 'mapnik');
  embed.searchParams.set('marker', `${lat},${lon}`);

  const link = new URL('https://www.openstreetmap.org/');
  link.searchParams.set('mlat', String(lat));
  link.searchParams.set('mlon', String(lon));
  link.hash = `map=${zoom}/${lat}/${lon}`;

  return { embedUrl: embed.toString(), linkUrl: link.toString() };
}

function normalizeHttpUrl(urlValue) {
  if (!urlValue || typeof urlValue !== 'string') return null;

  try {
    const parsed = new URL(urlValue);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

function buildHomepageSponsorCard(sponsor, tierName) {
  const card = document.createElement('a');
  card.className = 'sponsor-card';
  if (sponsor.logoBackground === 'light') card.classList.add('sponsor-card--light');

  let safeHref = '#';
  const rawUrl = sponsor?.url;
  if (typeof rawUrl === 'string' && rawUrl.trim() !== '') {
    try {
      const u = new URL(rawUrl, window.location.href);
      if (u.protocol === 'http:' || u.protocol === 'https:') safeHref = u.toString();
    } catch {}
  }
  card.href = safeHref;
  card.target = '_blank';
  card.rel = 'noopener noreferrer';
  card.title = sponsor.name;
  const tierPart = tierName ? ` — ${uiText('sponsors.tierSuffix', 'sponsor')} ${tierName}` : '';
  card.setAttribute('aria-label', `${sponsor.name}${tierPart} (${uiText('sponsors.newTab', 'si apre in una nuova scheda')})`);
  if (sponsor.logo) {
    const img = document.createElement('img');
    img.src = sponsor.logo;
    img.alt = sponsor.name;
    img.loading = 'lazy';
    card.appendChild(img);
  } else {
    const name = document.createElement('div');
    name.className = 'sponsor-card__name';
    name.textContent = sponsor.name;
    card.appendChild(name);
  }

  return card;
}

function sortSponsorTiersByPriority(a, b) {
  const order = ['diamond', 'platinum', 'gold', 'silver'];
  const aName = (a?.name || '').toLowerCase();
  const bName = (b?.name || '').toLowerCase();

  const aIdx = order.indexOf(aName);
  const bIdx = order.indexOf(bName);

  const safeA = aIdx === -1 ? Number.MAX_SAFE_INTEGER : aIdx;
  const safeB = bIdx === -1 ? Number.MAX_SAFE_INTEGER : bIdx;

  if (safeA !== safeB) return safeA - safeB;
  return aName.localeCompare(bName);
}

async function loadCfpFromEditions(configUrl, requestedEdition) {
  const editionData = await loadSiteEditionData(configUrl, requestedEdition);
  return editionData?.cfp || null;
}

const _editionDataCache = new Map();

async function loadSiteEditionData(configUrl, requestedEdition) {
  const cacheKey = `${configUrl}::${requestedEdition || ''}`;
  if (_editionDataCache.has(cacheKey)) {
    return _editionDataCache.get(cacheKey);
  }

  const promise = (async () => {
    try {
      const res = await fetch(configUrl);
      if (!res.ok) return null;

      const payload = await res.json();
      const editions = payload?.editions;
      if (!editions || typeof editions !== 'object') return null;

      const editionKey = requestedEdition || payload?.activeEdition;
      if (!editionKey || !editions[editionKey]) return null;

      const editionIndexEntry = editions[editionKey];
      const configPath = editionIndexEntry?.configUrl;

      if (!configPath) return editionIndexEntry;

      const detailRes = await fetch(configPath);
      if (!detailRes.ok) return editionIndexEntry;

      const detailPayload = await detailRes.json();
      return { ...editionIndexEntry, ...detailPayload };
    } catch {
      return null;
    }
  })();

  _editionDataCache.set(cacheKey, promise);
  return promise;
}
