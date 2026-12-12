/* ============================================================
   XmasDev — agenda.js
   Fetches sessions from the Sessionize API and renders them.

   Configuration:
     Set SESSIONIZE_API_URL below to your event's Sessionize
     endpoint, e.g.:
       https://sessionize.com/api/v2/YOUR_EVENT_ID/view/All
   ============================================================ */

const LEGACY_SESSIONIZE_API_URL =
  'https://sessionize.com/api/v2/YOUR_EVENT_ID/view/All';

/* Track colour palette — cycles through these */
const TRACK_COLORS = [
  { bg: 'rgba(230,57,70,0.15)', text: '#ff6b74' },
  { bg: 'rgba(56,139,253,0.15)', text: '#79c0ff' },
  { bg: 'rgba(45,198,83,0.15)', text: '#56d364' },
  { bg: 'rgba(244,208,63,0.15)', text: '#f4d03f' },
  { bg: 'rgba(188,140,255,0.15)', text: '#d2a8ff' },
  { bg: 'rgba(255,166,0,0.15)', text: '#ffa600' },
];

/* Room lookup {id → name}, filled in by renderAgenda */
let roomNames = {};

/* Sessions needing a dedicated ticket (e.g. workshops), from the edition's
   agenda.ticketRequired config: { roomIds: [], sessionIds: [], url } */
let ticketRequired = null;

document.addEventListener('DOMContentLoaded', async () => {
  const container = document.getElementById('agenda-container');
  if (!container) return;

  showLoading(container);

  try {
    const agendaContext = await resolveAgendaContext(container);
    applyAgendaSubtitle(agendaContext.editionData);

    if (agendaContext.unavailable) {
      showAgendaSoon(container);
      return;
    }

    // Once the event is over there is nothing left to buy: drop ticket badges and CTAs.
    const eventOver = typeof isEditionOver === 'function' && isEditionOver(agendaContext.editionData);
    ticketRequired = eventOver ? null : (agendaContext.editionData?.agenda?.ticketRequired || null);

    const endpoint = agendaContext.endpoint;
    const data = await fetchAgenda(endpoint);
    renderAgenda(container, data);
  } catch (err) {
    console.error('Agenda fetch error:', err);
    showError(container, err.message);
  }
});

/* ---- Data fetching ----------------------------------------- */
async function fetchAgenda(sessionizeApiUrl) {
  const res = await fetch(sessionizeApiUrl);
  if (!res.ok) {
    throw new Error(`Could not load agenda (HTTP ${res.status}).`);
  }
  const data = await res.json();
  await mergeServiceSessions(data, sessionizeApiUrl);
  return data;
}

/* The /view/All endpoint omits service sessions (registration, coffee
   breaks, lunch…): those only exist in the GridSmart view, so we fetch
   it too and merge them into the session list. */
async function mergeServiceSessions(data, sessionizeApiUrl) {
  if (!data || !Array.isArray(data.sessions)) return;

  const gridUrl = sessionizeApiUrl.replace(/\/view\/All\b/i, '/view/GridSmart');
  if (gridUrl === sessionizeApiUrl) return;

  try {
    const res = await fetch(gridUrl);
    if (!res.ok) return;
    const days = await res.json();
    if (!Array.isArray(days)) return;

    const known = new Set(data.sessions.map((s) => String(s.id)));
    days.forEach((day) => {
      (day.rooms || []).forEach((room) => {
        (room.sessions || []).forEach((s) => {
          if (!(s.isServiceSession || s.isPlenumSession)) return;
          if (known.has(String(s.id))) return;
          known.add(String(s.id));
          data.sessions.push({ ...s, roomId: s.roomId ?? room.id });
        });
      });
    });
  } catch {
    /* Breaks are nice-to-have — still render the talks without them. */
  }
}

async function resolveAgendaContext(container) {
  const configUrl = container.dataset.agendaConfig || 'data/editions.json';
  const queryEdition = new URLSearchParams(window.location.search).get('edition');
  const requestedEdition = queryEdition || container.dataset.edition;

  const context = await loadEditionDataFromIndex(configUrl, requestedEdition);
  const settings = context?.editionData?.agenda;
  const enabled = settings?.enabled;
  const endpoint = (settings?.sessionizeApiUrl || '').trim();

  if (enabled === false) {
    return {
      unavailable: true,
      endpoint: '',
      editionData: context?.editionData || null,
      editionKey: context?.editionKey || null,
    };
  }

  if (endpoint) {
    return {
      unavailable: false,
      endpoint,
      editionData: context.editionData,
      editionKey: context.editionKey,
    };
  }

  return {
    unavailable: true,
    endpoint: '',
    editionData: context?.editionData || null,
    editionKey: context?.editionKey || null,
  };
}

async function loadEditionDataFromIndex(configUrl, requestedEdition) {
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

    if (!configPath) {
      return {
        editionKey,
        editionData: editionIndexEntry,
        indexPayload: payload,
      };
    }

    const detailRes = await fetch(configPath);
    if (!detailRes.ok) {
      return {
        editionKey,
        editionData: editionIndexEntry,
        indexPayload: payload,
      };
    }

    const detailPayload = await detailRes.json();
    return {
      editionKey,
      editionData: { ...editionIndexEntry, ...detailPayload },
      indexPayload: payload,
    };
  } catch {
    return null;
  }
}

function applyAgendaSubtitle(editionData) {
  const subtitleEl = document.getElementById('agenda-subtitle');
  if (!subtitleEl) return;

  const configured = agenda_tr(editionData?.agenda?.subtitle);
  if (configured && String(configured).trim()) {
    subtitleEl.textContent = String(configured).trim();
  }
}

/* ---- Main render ------------------------------------------- */
function renderAgenda(container, data) {
  const views = normalizeAgendaViews(data);

  if (!views.length) {
    showEmpty(container);
    return;
  }

  /*
   * Sessionize /view/All returns an array of "view" objects.
   * We look for the GridSmart or Sessions view.
   * Each view has:  { title, hasColumns, hasSessions, ... sessions|rooms }
   *
   * For a flat view (Sessions):  data[n].sessions  → array of sessions
   * For a grid view (GridSmart): data[n].rooms      → array of rooms
   *                              data[n].timeSlots  → array of time slots
   *
   * We handle both layouts gracefully.
   */

  // Build speaker lookup  {id → speaker}
  const speakers = buildSpeakerMap(views);
  // Build room lookup  {id → name}, used by the session detail popup
  roomNames = buildRoomNameMap(views);
  // Build category/track lookup
  const trackColors = buildTrackColorMap(views);

  // Find a grid-style or sessions-style view
  const gridView = views.find((v) => v.hasColumns === true);
  const sessionsView = views.find((v) => (v.hasSessions || Array.isArray(v.sessions)) && !v.hasColumns);

  if (gridView) {
    renderGridView(container, gridView, speakers, trackColors);
  } else if (sessionsView) {
    renderFlatView(container, sessionsView.sessions, speakers, trackColors, sessionsView);
  } else {
    // Try to gather all sessions from every view
    const allSessions = views.flatMap((v) => v.sessions || []);
    if (allSessions.length) {
      renderFlatView(container, allSessions, speakers, trackColors, null);
    } else {
      showEmpty(container);
    }
  }
}

function normalizeAgendaViews(payload) {
  if (Array.isArray(payload)) return payload;

  if (!payload || typeof payload !== 'object') return [];

  if (Array.isArray(payload.views)) return payload.views;
  if (Array.isArray(payload.data)) return payload.data;

  const hasViewShape =
    Array.isArray(payload.sessions) ||
    Array.isArray(payload.rooms) ||
    payload.hasColumns === true ||
    payload.hasSessions === true;

  if (hasViewShape) {
    const hasRoomSessions = Array.isArray(payload.rooms)
      && payload.rooms.some((r) => Array.isArray(r?.sessions) && r.sessions.length > 0);
    const hasTimeSlots = Array.isArray(payload.timeSlots) && payload.timeSlots.length > 0;

    const inferred = {
      ...payload,
      hasColumns: payload.hasColumns ?? (hasTimeSlots || hasRoomSessions),
      hasSessions: payload.hasSessions ?? Array.isArray(payload.sessions),
    };
    return [inferred];
  }

  return [];
}

/* ---- Grid view (rooms × timeslots) ------------------------- */
function renderGridView(container, view, speakers, trackColors) {
  container.innerHTML = '';

  const rooms = view.rooms || [];
  if (!rooms.length) { showEmpty(container); return; }

  // Create a room tab per room
  const tabBar = createEl('div', 'agenda-tabs');
  const panels = createEl('div', '');

  rooms.forEach((room, idx) => {
    const tab = createEl('button', 'agenda-tab');
    tab.textContent = room.name;
    tab.dataset.idx = idx;
    if (idx === 0) tab.classList.add('active');

    const panel = createEl('div', 'agenda-grid');
    panel.id = `room-panel-${idx}`;
    panel.hidden = idx !== 0;

    // Render sessions in this room
    const sessions = room.sessions || [];
    const byTime = groupByStartTime(sessions);

    Object.entries(byTime).forEach(([time, group]) => {
      panel.appendChild(buildTimeslot(time, group, speakers, trackColors));
    });

    tab.addEventListener('click', () => {
      tabBar.querySelectorAll('.agenda-tab').forEach((t) => t.classList.remove('active'));
      panels.querySelectorAll('.agenda-grid').forEach((p) => { p.hidden = true; });
      tab.classList.add('active');
      panel.hidden = false;
    });

    tabBar.appendChild(tab);
    panels.appendChild(panel);
  });

  container.appendChild(tabBar);
  container.appendChild(panels);
}

/* ---- Flat view (list of sessions) -------------------------- */
function renderFlatView(container, sessions, speakers, trackColors, view) {
  container.innerHTML = '';

  if (!sessions.length) { showEmpty(container); return; }

  const rooms = Array.isArray(view?.rooms) ? view.rooms : [];
  if (rooms.length > 1) {
    renderMultiTrackView(container, sessions, rooms, speakers, trackColors);
    return;
  }

  const grid = createEl('div', 'agenda-grid');
  const byTime = groupByStartTime(sessions);

  Object.entries(byTime).forEach(([time, group]) => {
    grid.appendChild(buildTimeslot(time, group, speakers, trackColors));
  });

  container.appendChild(grid);
}

function renderMultiTrackView(container, sessions, rooms, speakers, trackColors) {
  container.innerHTML = '';

  const tabs = createEl('div', 'agenda-tabs');
  const panel = createEl('div', 'agenda-grid');
  let selectedRoomId = null;

  const allTab = createEl('button', 'agenda-tab active');
  allTab.textContent = agendaUi('agenda.allTracks', 'Tutte le track');
  tabs.appendChild(allTab);

  rooms.forEach((room) => {
    const tab = createEl('button', 'agenda-tab');
    tab.textContent = room.name;
    tabs.appendChild(tab);

    tab.addEventListener('click', () => {
      tabs.querySelectorAll('.agenda-tab').forEach((t) => t.classList.remove('active'));
      tab.classList.add('active');
      selectedRoomId = room.id;
      renderSelectedTrack();
    });
  });

  allTab.addEventListener('click', () => {
    tabs.querySelectorAll('.agenda-tab').forEach((t) => t.classList.remove('active'));
    allTab.classList.add('active');
    selectedRoomId = null;
    renderSelectedTrack();
  });

  function renderSelectedTrack() {
    panel.innerHTML = '';

    if (!selectedRoomId) {
      const full = buildTracksGridPanel(sessions, rooms, speakers, trackColors);
      panel.appendChild(full);
      return;
    }

    const selectedRoom = rooms.find((r) => Number(r.id) === Number(selectedRoomId));
    const roomSessions = sessions.filter((s) => isSessionInRoom(s, selectedRoomId) || isGlobalServiceSession(s, rooms));
    const byTime = groupByStartTime(roomSessions);

    Object.entries(byTime).forEach(([time, group]) => {
      const ordered = sortSessionsByTrack(group, rooms);
      panel.appendChild(buildTimeslot(time, ordered, speakers, trackColors));
    });

    if (!Object.keys(byTime).length) {
      panel.innerHTML = `<p class="state-empty">${agendaUi('agenda.noSessionsTrack', 'Nessuna sessione disponibile per questa track.')}</p>`;
    }
  }

  renderSelectedTrack();

  container.appendChild(tabs);
  container.appendChild(panel);
}

/* The "all tracks" view is a single CSS grid: one row per start time,
   one column per track. Sessions longer than a slot (e.g. a half-day
   workshop) span every row until their end time. */
function buildTracksGridPanel(sessions, rooms, speakers, trackColors) {
  const panel = createEl('div', 'agenda-grid agenda-grid--tracks');
  panel.style.setProperty('--tracks-count', String(Math.max(rooms.length, 1)));

  const times = Object.keys(groupByStartTime(sessions));
  if (!times.length) {
    panel.innerHTML = `<p class="state-empty">${agendaUi('agenda.noSessionsEdition', 'Nessuna sessione disponibile per questa edizione.')}</p>`;
    return panel;
  }

  // Grid row 1 holds the track headers, so slot i lives on row i + 2
  // and track j on column j + 2 (column 1 is the time label).
  const cells = [];
  const addCell = (el, slot, slotEnd, col, colEnd) => {
    el.style.gridRow = `${slot + 2} / ${slotEnd + 2}`;
    el.style.gridColumn = `${col + 2} / ${colEnd + 2}`;
    cells.push({ el, slot, col });
  };

  rooms.forEach((room, idx) => {
    const cell = createEl('div', 'agenda-tracks-header__cell');
    cell.textContent = room.name;
    cell.style.gridRow = '1';
    cell.style.gridColumn = String(idx + 2);
    panel.appendChild(cell);
  });

  // occupied[slot][track] — true once a session covers that cell
  const occupied = times.map(() => rooms.map(() => false));

  const endSlot = (session, slot) => {
    if (!session.endsAt) return slot + 1;
    const idx = times.findIndex((t) => t.localeCompare(session.endsAt) >= 0);
    return idx === -1 ? times.length : Math.max(idx, slot + 1);
  };

  // Track sessions first, so that breaks only fill the tracks left free
  times.forEach((time, slot) => {
    rooms.forEach((room, track) => {
      const group = sessions.filter((s) =>
        s.startsAt === time && isSessionInRoom(s, room.id) && !isGlobalServiceSession(s, rooms));
      if (!group.length) return;

      const end = Math.max(...group.map((s) => endSlot(s, slot)));
      const col = createEl('div', 'timeslot__track-col');
      group.forEach((s) => col.appendChild(buildSessionCard(s, speakers, trackColors)));
      addCell(col, slot, end, track, track + 1);
      for (let i = slot; i < end; i++) occupied[i][track] = true;
    });
  });

  times.forEach((time, slot) => {
    const group = sessions.filter((s) => s.startsAt === time);
    const globalService = group.filter((s) => isGlobalServiceSession(s, rooms));

    // Plenum sessions (breaks, lunch…) span every contiguous run of free tracks
    if (globalService.length) {
      let track = 0;
      while (track < rooms.length) {
        if (occupied[slot][track]) { track++; continue; }
        const start = track;
        while (track < rooms.length && !occupied[slot][track]) occupied[slot][track++] = true;

        const full = createEl('div', 'timeslot__track-col');
        globalService.forEach((s) => full.appendChild(buildSessionCard(s, speakers, trackColors)));
        addCell(full, slot, slot + 1, start, track);
      }
    }

    // Skip the "—" placeholders when the slot only holds plenum sessions
    // (breaks, lunch…): a row of empty cells would just add noise.
    if (group.length === globalService.length) return;
    rooms.forEach((room, track) => {
      if (occupied[slot][track]) return;
      const empty = createEl('div', 'timeslot__track-empty');
      empty.textContent = '—';
      addCell(empty, slot, slot + 1, track, track + 1);
    });
  });

  // Append in reading order (time label, then tracks left to right) so the
  // stacked mobile layout, which ignores grid placement, stays chronological.
  times.forEach((time, slot) => {
    const timeEl = createEl('div', 'timeslot__time');
    timeEl.textContent = formatTime(time);
    timeEl.style.gridRow = String(slot + 2);
    timeEl.style.gridColumn = '1';
    panel.appendChild(timeEl);

    cells
      .filter((c) => c.slot === slot)
      .sort((a, b) => a.col - b.col)
      .forEach((c) => panel.appendChild(c.el));
  });

  return panel;
}

/* ---- Build a single time-slot row -------------------------- */
function buildTimeslot(time, sessions, speakers, trackColors) {
  const row = createEl('div', 'timeslot');

  const timeEl = createEl('div', 'timeslot__time');
  timeEl.textContent = formatTime(time);

  const sessionList = createEl('div', 'timeslot__sessions');
  sessions.forEach((s) =>
    sessionList.appendChild(buildSessionCard(s, speakers, trackColors))
  );

  row.appendChild(timeEl);
  row.appendChild(sessionList);
  return row;
}

/* ---- Build a single session card --------------------------- */
function buildSessionCard(session, speakers, trackColors) {
  const isBreak = session.isServiceSession || session.isPlenumSession;
  const card = createEl('div', isBreak ? 'session-card session-card--break' : 'session-card');

  const meta = createEl('div', 'session-card__meta');

  // Track badge
  if (Array.isArray(session.categoryItems) && session.categoryItems.length) {
    const item = session.categoryItems[0];
    const badge = createEl('span', 'session-card__track');
    const color = trackColors[item.id] || trackColors['default'];
    badge.style.background = color.bg;
    badge.style.color = color.text;
    badge.textContent = item.name;
    meta.appendChild(badge);
  }

  if (requiresTicket(session)) meta.appendChild(buildTicketBadge());

  // Start–end time
  if (session.startsAt) {
    const time = createEl('span', 'session-card__time');
    const start = formatTime(session.startsAt);
    const end = session.endsAt ? formatTime(session.endsAt) : '';
    time.textContent = end ? `${start} – ${end}` : start;
    meta.appendChild(time);
  }

  if (meta.childNodes.length) card.appendChild(meta);

  const title = createEl('div', 'session-card__title');
  title.textContent = session.title;
  card.appendChild(title);

  if (session.description) {
    const desc = createEl('div', 'session-card__description');
    desc.textContent = session.description;
    card.appendChild(desc);
  }

  // Speakers
  if (session.speakers && session.speakers.length) {
    const speakersEl = createEl('div', 'session-card__speakers');
    session.speakers.forEach((ref) => {
      const speakerId = typeof ref === 'string' ? ref : ref?.id;
      const sp = speakerId ? (speakers[speakerId] || ref) : ref;
      const speakerEl = createEl('div', 'session-card__speaker');

      if (sp.profilePicture) {
        const img = createEl('img');
        img.src = sp.profilePicture;
        img.alt = sp.fullName || sp.name || '';
        img.width = 28;
        img.height = 28;
        img.loading = 'lazy';
        speakerEl.appendChild(img);
      }

      const name = createEl('span');
      name.textContent = sp.fullName || sp.name || (typeof ref === 'string' ? ref : '');
      speakerEl.appendChild(name);
      speakersEl.appendChild(speakerEl);
    });
    card.appendChild(speakersEl);
  }

  // Talks open a detail popup; breaks have nothing more to show
  if (!isBreak) {
    card.classList.add('session-card--clickable');
    card.tabIndex = 0;
    card.setAttribute('role', 'button');
    card.setAttribute('aria-haspopup', 'dialog');
    card.addEventListener('click', () => openSessionDialog(session, speakers, trackColors));
    card.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        openSessionDialog(session, speakers, trackColors);
      }
    });
  }

  return card;
}

/* ---- Session detail popup ---------------------------------- */
function getSessionDialog() {
  let dialog = document.getElementById('session-dialog');
  if (dialog) return dialog;

  dialog = createEl('dialog', 'session-dialog');
  dialog.id = 'session-dialog';
  dialog.setAttribute('aria-labelledby', 'session-dialog-title');

  // Close when clicking on the backdrop (outside the dialog box)
  dialog.addEventListener('click', (e) => {
    if (e.target === dialog) dialog.close();
  });

  document.body.appendChild(dialog);
  return dialog;
}

function openSessionDialog(session, speakers, trackColors) {
  const dialog = getSessionDialog();
  dialog.innerHTML = '';

  const box = createEl('div', 'session-dialog__box');

  const closeBtn = createEl('button', 'session-dialog__close');
  closeBtn.type = 'button';
  closeBtn.setAttribute('aria-label', agendaUi('agenda.close', 'Chiudi'));
  closeBtn.textContent = '×';
  closeBtn.addEventListener('click', () => dialog.close());
  box.appendChild(closeBtn);

  const meta = createEl('div', 'session-dialog__meta');

  if (Array.isArray(session.categoryItems) && session.categoryItems.length) {
    const item = session.categoryItems[0];
    const badge = createEl('span', 'session-card__track');
    const color = trackColors[item.id] || trackColors['default'];
    badge.style.background = color.bg;
    badge.style.color = color.text;
    badge.textContent = item.name;
    meta.appendChild(badge);
  }

  if (requiresTicket(session)) meta.appendChild(buildTicketBadge());

  const details = [];
  if (session.startsAt) {
    const start = formatTime(session.startsAt);
    const end = session.endsAt ? formatTime(session.endsAt) : '';
    details.push(end ? `${start} – ${end}` : start);
  }
  const room = session.room || roomNames[session.roomId];
  if (room) details.push(room);

  if (details.length) {
    const info = createEl('span', 'session-dialog__info');
    info.textContent = details.join(' · ');
    meta.appendChild(info);
  }

  if (meta.childNodes.length) box.appendChild(meta);

  const title = createEl('h2', 'session-dialog__title');
  title.id = 'session-dialog-title';
  title.textContent = session.title;
  box.appendChild(title);

  if (requiresTicket(session)) {
    const note = createEl('div', 'session-dialog__ticket');
    const text = createEl('p');
    text.textContent = agendaUi('agenda.ticketNote', 'Questa sessione richiede un biglietto dedicato, da acquistare separatamente rispetto alla registrazione alla conferenza.');
    note.appendChild(text);

    if (ticketRequired.url) {
      const link = createEl('a', 'btn btn--primary');
      link.href = ticketRequired.url;
      link.target = '_blank';
      link.rel = 'noopener';
      link.textContent = agendaUi('agenda.ticketCta', 'Acquista il biglietto →');
      note.appendChild(link);
    }
    box.appendChild(note);
  }

  if (session.description) {
    const desc = createEl('p', 'session-dialog__description');
    desc.textContent = session.description;
    box.appendChild(desc);
  }

  if (session.speakers && session.speakers.length) {
    const speakersEl = createEl('div', 'session-dialog__speakers');
    session.speakers.forEach((ref) => {
      const speakerId = typeof ref === 'string' ? ref : ref?.id;
      const sp = speakerId ? (speakers[speakerId] || ref) : ref;
      const speakerEl = createEl('div', 'session-dialog__speaker');

      if (sp.profilePicture) {
        const img = createEl('img');
        img.src = sp.profilePicture;
        img.alt = '';
        img.width = 48;
        img.height = 48;
        speakerEl.appendChild(img);
      }

      const text = createEl('div');
      const name = createEl('div', 'session-dialog__speaker-name');
      name.textContent = sp.fullName || sp.name || (typeof ref === 'string' ? ref : '');
      text.appendChild(name);

      if (sp.tagLine) {
        const tagLine = createEl('div', 'session-dialog__speaker-tagline');
        tagLine.textContent = sp.tagLine;
        text.appendChild(tagLine);
      }

      speakerEl.appendChild(text);
      speakersEl.appendChild(speakerEl);
    });
    box.appendChild(speakersEl);
  }

  dialog.appendChild(box);
  dialog.showModal();
  closeBtn.focus();
}

/* ---- Helpers ----------------------------------------------- */
function buildRoomNameMap(data) {
  const map = {};
  data.forEach((view) => {
    (view.rooms || []).forEach((room) => {
      map[room.id] = room.name;
    });
  });
  return map;
}

function buildSpeakerMap(data) {
  if (!Array.isArray(data)) return {};

  const map = {};
  data.forEach((view) => {
    (view.speakers || []).forEach((sp) => {
      map[sp.id] = sp;
    });
  });
  return map;
}

function buildTrackColorMap(data) {
  if (!Array.isArray(data)) return { default: TRACK_COLORS[0] };

  const map = { default: TRACK_COLORS[0] };
  let colorIndex = 0;
  data.forEach((view) => {
    (view.sessions || []).forEach((session) => {
      (session.categoryItems || []).forEach((item) => {
        if (item?.id && !map[item.id]) {
          map[item.id] = TRACK_COLORS[colorIndex % TRACK_COLORS.length];
          colorIndex++;
        }
      });
    });
  });
  return map;
}

function requiresTicket(session) {
  if (!ticketRequired) return false;
  const roomIds = (ticketRequired.roomIds || []).map(Number);
  const sessionIds = (ticketRequired.sessionIds || []).map(String);
  return roomIds.includes(Number(session.roomId)) || sessionIds.includes(String(session.id));
}

function buildTicketBadge() {
  const badge = createEl('span', 'session-card__ticket');
  badge.textContent = agendaUi('agenda.ticketBadge', '🎟 Biglietto dedicato');
  return badge;
}

function isSessionInRoom(session, roomId) {
  return Number(session?.roomId) === Number(roomId);
}

function isGlobalServiceSession(session, rooms) {
  if (!(session?.isServiceSession || session?.isPlenumSession)) return false;

  // Plenum sessions (lunch, coffee breaks…) span every track even though
  // Sessionize assigns them to a single room.
  if (session.isPlenumSession) return true;

  const hasKnownRoom = rooms.some((r) => isSessionInRoom(session, r.id));
  return !hasKnownRoom;
}

function sortSessionsByTrack(sessions, rooms) {
  const roomOrder = new Map(rooms.map((r, idx) => [Number(r.id), idx]));
  return [...sessions].sort((a, b) => {
    const aBreak = (a.isServiceSession || a.isPlenumSession) ? 0 : 1;
    const bBreak = (b.isServiceSession || b.isPlenumSession) ? 0 : 1;
    if (aBreak !== bBreak) return aBreak - bBreak;

    const aIdx = roomOrder.has(Number(a.roomId)) ? roomOrder.get(Number(a.roomId)) : Number.MAX_SAFE_INTEGER;
    const bIdx = roomOrder.has(Number(b.roomId)) ? roomOrder.get(Number(b.roomId)) : Number.MAX_SAFE_INTEGER;
    if (aIdx !== bIdx) return aIdx - bIdx;

    return (a.title || '').localeCompare(b.title || '');
  });
}

function groupByStartTime(sessions) {
  const map = {};
  sessions.forEach((s) => {
    const key = s.startsAt || '00:00';
    if (!map[key]) map[key] = [];
    map[key].push(s);
  });
  // Sort by time
  return Object.fromEntries(
    Object.entries(map).sort(([a], [b]) => a.localeCompare(b))
  );
}

function formatTime(isoOrTime) {
  if (!isoOrTime) return '';
  try {
    const d = new Date(isoOrTime);
    if (isNaN(d.getTime())) return isoOrTime;
    return d.toLocaleTimeString(agendaLocale(), { hour: '2-digit', minute: '2-digit' });
  } catch {
    return isoOrTime;
  }
}

function createEl(tag, className) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  return el;
}

/* ---- State helpers ----------------------------------------- */
function agenda_tr(value) {
  return (window.I18n && typeof window.I18n.pick === 'function') ? window.I18n.pick(value) : value;
}
function agendaUi(key, fallback) {
  return (window.I18n && typeof window.I18n.t === 'function') ? window.I18n.t(key, fallback) : fallback;
}
function agendaLocale() {
  return (window.I18n && window.I18n.lang === 'en') ? 'en-GB' : 'it-IT';
}

function showLoading(container) {
  container.innerHTML = `
    <div class="state-loading">
      <div class="spinner"></div>
      <p>${agendaUi('agenda.loading', 'Caricamento agenda in corso…')}</p>
    </div>`;
}

function showError(container, message) {
  container.innerHTML = `
    <div class="state-error">
      <p>⚠️ ${agendaUi('agenda.error', "Impossibile caricare l'agenda.")}</p>
      <p style="font-size:0.85rem;margin-top:0.5rem;">${escapeHtml(message)}</p>
    </div>`;
}

function showEmpty(container) {
  container.innerHTML = `
    <div class="state-empty">
      <p>🗓 ${agendaUi('agenda.empty', 'Nessuna sessione disponibile per il momento.')}</p>
    </div>`;
}

function showAgendaSoon(container) {
  container.innerHTML = `
    <div class="state-empty">
      <p>🗓 ${agendaUi('agenda.soon', "L'agenda sarà disponibile a breve. Torna presto!")}</p>
    </div>`;
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}
