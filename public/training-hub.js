const HUB_KEY = 'a-training-hub.v1';
const WORKOUT_KEY = 'paceform.v1';
const defaultHub = {
  settings: {
    blockType: 'foundation', blockStart: '', tripStart: '', tripEnd: '',
    runThresholdPace: '4:30', runThresholdHeartRate: 184, runZone2Low: 135, runZone2High: 148,
    bikeFtp: 198, bikeTest20: 208, bikeZone2Low: 125, bikeZone2High: 140,
    swimIntervals: '6 × 50 m', swimVolume: 1500,
    legFreshness: 'Beine locker halten vor Schlüssel- und Testeinheiten.',
  },
  sessions: [],
  logs: [],
  sleepEntries: [],
};

function loadHub() {
  try {
    const saved = JSON.parse(localStorage.getItem(HUB_KEY) || '{}');
    return {
      ...defaultHub,
      ...saved,
      settings: { ...defaultHub.settings, ...saved.settings },
      sessions: Array.isArray(saved.sessions) ? saved.sessions : [],
      logs: Array.isArray(saved.logs) ? saved.logs : [],
      sleepEntries: Array.isArray(saved.sleepEntries) ? saved.sleepEntries : [],
    };
  } catch {
    return structuredClone(defaultHub);
  }
}

let hub = loadHub();
let weekOffset = 0;
let activeHubTab = 'week';

function saveHub() {
  localStorage.setItem(HUB_KEY, JSON.stringify(hub));
}

function getWorkoutStore() {
  try {
    const store = JSON.parse(localStorage.getItem(WORKOUT_KEY) || '{}');
    return {
      activities: Array.isArray(store.activities) ? store.activities : [],
      plans: Array.isArray(store.plans) ? store.plans : [],
    };
  } catch {
    return { activities: [], plans: [] };
  }
}

function updateWorkoutStore(update) {
  let store;
  try {
    store = JSON.parse(localStorage.getItem(WORKOUT_KEY) || '{}');
  } catch {
    store = {};
  }
  store.activities = Array.isArray(store.activities) ? store.activities : [];
  store.plans = Array.isArray(store.plans) ? store.plans : [];
  update(store);
  localStorage.setItem(WORKOUT_KEY, JSON.stringify(store));
  window.dispatchEvent(new Event('a-training:workouts-updated'));
  return store;
}

function planKind(type = '') {
  const normalized = String(type).toLowerCase().replace(/[_\s-]/g, '');
  if (['run', 'virtualrun', 'trailrun', 'hike', 'walk'].includes(normalized)) return 'run';
  if (['ride', 'virtualride', 'bike', 'cycling'].includes(normalized)) return 'bike';
  if (['swim', 'openwaterswim'].includes(normalized)) return 'swim';
  if (['triathlon', 'brick', 'koppel'].includes(normalized)) return 'brick';
  if (['weighttraining', 'strength', 'kraft', 'workout'].includes(normalized)) return 'strength';
  if (['recovery', 'rest', 'pause'].includes(normalized)) return 'recovery';
  return 'other';
}

function planIntensity(plan) {
  const value = String(plan.intensity || '').toLowerCase();
  if (/key|test|schluessel|schlüssel|wettkampf/.test(value)) return 'key';
  if (/hard|intensiv|interval|tempo|threshold|schwelle/.test(value)) return 'hard';
  if (/easy|locker|z1|z2|grundlage/.test(value)) return 'easy';
  const zones = Array.isArray(plan.zoneMinutes) ? plan.zoneMinutes.map((minutes) => Number(minutes) || 0) : [];
  if (zones[3] > 0 || zones[4] > 0) return 'hard';
  if (zones[0] > 0 || zones[1] > 0) return 'easy';
  return '';
}

function getFixedSessions() {
  const plans = getWorkoutStore().plans.map((plan) => ({
    ...plan,
    source: 'workout-plan',
    kind: planKind(plan.type),
    intensity: planIntensity(plan),
    zoneMinutes: Array.isArray(plan.zoneMinutes) ? plan.zoneMinutes : [],
  }));
  const legacyHubSessions = hub.sessions.map((session) => ({
    ...session,
    source: 'hub-plan',
    kind: session.kind || planKind(session.type),
    zoneMinutes: Array.isArray(session.zoneMinutes) ? session.zoneMinutes : [],
  }));
  return [...plans, ...legacyHubSessions];
}

function localDateKey(date = new Date()) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function dateFromKey(value) {
  return value ? new Date(`${value}T12:00:00`) : null;
}

function shiftDate(value, days) {
  const date = dateFromKey(value);
  if (!date) return '';
  date.setDate(date.getDate() + days);
  return localDateKey(date);
}

function weekStart(date = new Date(), offset = weekOffset) {
  const monday = new Date(date.getFullYear(), date.getMonth(), date.getDate(), 12);
  monday.setDate(monday.getDate() - ((monday.getDay() + 6) % 7));
  monday.setDate(monday.getDate() + offset * 7);
  return monday;
}

function isoWeek(date) {
  const utcDate = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
  utcDate.setUTCDate(utcDate.getUTCDate() + 4 - (utcDate.getUTCDay() || 7));
  const yearStart = new Date(Date.UTC(utcDate.getUTCFullYear(), 0, 1));
  return Math.ceil(((utcDate - yearStart) / 86400000 + 1) / 7);
}

function formatDate(value, options = { day: '2-digit', month: 'short' }) {
  const date = dateFromKey(value);
  return date ? new Intl.DateTimeFormat('de-DE', options).format(date) : 'Datum offen';
}

function escapeHtml(value = '') {
  return String(value).replace(/[&<>"']/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);
}

function notify(message, error = false) {
  const notice = document.querySelector('#hub-notice');
  notice.textContent = message;
  notice.classList.toggle('is-error', error);
  notice.hidden = false;
  clearTimeout(notify.timer);
  notify.timer = setTimeout(() => { notice.hidden = true; }, 3500);
}

function openHub() {
  document.querySelectorAll('.view').forEach((view) => view.classList.toggle('is-visible', view.id === 'training-hub-view'));
  document.querySelectorAll('.nav-link').forEach((link) => link.classList.toggle('is-active', link.hasAttribute('data-hub-view')));
  document.querySelector('#page-crumb').textContent = 'ATHLETE HUB';
  history.replaceState(null, '', `${location.pathname}#training-hub`);
  renderHub();
}

function setHubTab(name) {
  activeHubTab = name;
  document.querySelectorAll('[data-hub-tab]').forEach((button) => {
    const active = button.dataset.hubTab === name;
    button.classList.toggle('is-active', active);
    button.setAttribute('aria-selected', String(active));
  });
  document.querySelectorAll('[data-hub-panel]').forEach((panel) => {
    panel.hidden = panel.dataset.hubPanel !== name;
  });
}

function renderBlock() {
  const settings = hub.settings;
  const blockType = document.querySelector('#hub-block-type');
  const blockStart = document.querySelector('#hub-block-start');
  const tripStart = document.querySelector('#hub-trip-start');
  const tripEnd = document.querySelector('#hub-trip-end');
  blockType.value = settings.blockType;
  blockStart.value = settings.blockStart;
  tripStart.value = settings.tripStart;
  tripEnd.value = settings.tripEnd;

  const titles = { foundation: 'Grundlagenblock', build: 'Aufbaublock', camp: 'Ferienblock · 3 Wochen', race: 'Wettkampfvorbereitung' };
  const thisWeek = weekStart(new Date(), 0);
  const currentWeek = isoWeek(new Date());
  document.querySelector('#hub-current-date').textContent = new Intl.DateTimeFormat('de-DE', { weekday: 'long', day: 'numeric', month: 'long' }).format(new Date());
  document.querySelector('#hub-week-number').textContent = `KW ${currentWeek}`;
  document.querySelector('#hub-block-title').textContent = titles[settings.blockType] || titles.foundation;
  const position = document.querySelector('#hub-block-position');
  const dates = document.querySelector('#hub-block-dates');
  if (!settings.blockStart) {
    position.textContent = 'Blockstart festlegen';
    dates.textContent = 'Wähle ein Startdatum für deine Blockplanung.';
  } else {
    const start = dateFromKey(settings.blockStart);
    const days = Math.floor((new Date(`${localDateKey()}T12:00:00`) - start) / 86400000);
    if (days < 0) {
      position.textContent = `Start in ${Math.abs(days)} Tagen`;
    } else if (settings.blockType === 'camp') {
      const campWeek = Math.floor(days / 7) + 1;
      position.textContent = campWeek <= 3 ? `Ferienblock · Woche ${campWeek} / 3` : 'Ferienblock abgeschlossen';
    } else {
      position.textContent = `Blockwoche ${Math.floor(days / 7) + 1}`;
    }
    const end = settings.blockType === 'camp' ? shiftDate(settings.blockStart, 20) : '';
    dates.textContent = `${formatDate(settings.blockStart, { day: 'numeric', month: 'short', year: 'numeric' })}${end ? ` – ${formatDate(end, { day: 'numeric', month: 'short', year: 'numeric' })}` : ''}`;
  }

  const trip = document.querySelector('#hub-trip-status');
  const tripActive = settings.tripStart && settings.tripEnd && settings.tripStart <= localDateKey() && settings.tripEnd >= localDateKey();
  trip.hidden = !tripActive;
  if (tripActive) trip.textContent = `München-Reise aktiv bis ${formatDate(settings.tripEnd)} · Rad-Einheiten verschieben.`;
  const selectedMonday = localDateKey(thisWeek);
  const selectedSunday = shiftDate(selectedMonday, 6);
  const overlap = settings.tripStart && settings.tripEnd && settings.tripStart <= selectedSunday && settings.tripEnd >= selectedMonday;
  const banner = document.querySelector('#hub-week-trip-banner');
  banner.hidden = !overlap;
  if (overlap) banner.textContent = `München ohne Rad · ${formatDate(settings.tripStart)} bis ${formatDate(settings.tripEnd)}. Plane Schwimmen, Laufpause oder Kraft ohne Fußdruck.`;
}

function renderSettings() {
  document.querySelectorAll('[data-setting]').forEach((input) => {
    input.value = hub.settings[input.dataset.setting] ?? '';
  });
}

function renderSleepSummary() {
  const start = localDateKey(weekStart(new Date(), 0));
  const end = shiftDate(start, 6);
  const entries = hub.sleepEntries.filter((entry) => entry.date >= start && entry.date <= end);
  const total = entries.reduce((sum, entry) => sum + (Number(entry.hours) || 0), 0);
  const average = entries.length ? total / entries.length : 0;
  document.querySelector('#hub-sleep-average').innerHTML = entries.length
    ? `${average.toLocaleString('de-DE', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} <small>h</small>`
    : '— <small>h</small>';
  document.querySelector('#hub-sleep-week-count').textContent = entries.length
    ? `${entries.length} ${entries.length === 1 ? 'Nacht' : 'Nächte'} eingetragen · ${total.toLocaleString('de-DE', { maximumFractionDigits: 1 })} h gesamt`
    : 'Noch keine Schlafdaten diese Woche.';
  const dateInput = document.querySelector('#hub-sleep-date');
  if (!dateInput.value) dateInput.value = localDateKey();
}

function getWeeklyTrainingHours() {
  const activities = getWorkoutStore().activities;
  return Array.from({ length: 8 }, (_, index) => {
    const startDate = weekStart(new Date(), index - 7);
    const start = localDateKey(startDate);
    const end = shiftDate(start, 6);
    const minutes = activities
      .filter((activity) => String(activity.date || '').slice(0, 10) >= start && String(activity.date || '').slice(0, 10) <= end)
      .reduce((sum, activity) => sum + (Number(activity.duration) || 0), 0);
    return { start, end, hours: minutes / 60 };
  });
}

function renderTrainingHours() {
  const weeks = getWeeklyTrainingHours();
  const current = weeks[weeks.length - 1];
  document.querySelector('#hub-hours-current').innerHTML = `${current.hours.toLocaleString('de-DE', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} <small>h</small>`;
  const maxHours = Math.max(2, Math.ceil(Math.max(...weeks.map((week) => week.hours)) / 2) * 2);
  const ticks = Array.from({ length: 5 }, (_, index) => Math.round(maxHours * (1 - index / 4) * 10) / 10);
  document.querySelector('#hub-hours-y-axis').innerHTML = ticks.map((tick) => `<span>${tick.toLocaleString('de-DE')} h</span>`).join('');
  document.querySelector('#hub-hours-grid').innerHTML = ticks.map(() => '<span></span>').join('');
  document.querySelector('#hub-hours-bars').innerHTML = weeks.map((week, index) => {
    const value = week.hours.toLocaleString('de-DE', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
    const height = Math.max(week.hours > 0 ? 2 : 0, week.hours / maxHours * 100);
    return `<div class="hub-hours-bar-column"><span class="hub-hours-bar-value">${value} h</span><div class="hub-hours-bar-track"><span class="hub-hours-bar ${index === weeks.length - 1 ? 'is-current' : ''}" style="height:${height}%"></span></div></div>`;
  }).join('');
  document.querySelector('#hub-hours-x-axis').innerHTML = weeks.map((week) => `<span>${formatDate(week.start, { day: '2-digit', month: '2-digit' })}<br>${formatDate(week.end, { day: '2-digit', month: '2-digit' })}</span>`).join('');
}

function saveSleepEntry() {
  const date = document.querySelector('#hub-sleep-date').value;
  const hours = Number(document.querySelector('#hub-sleep-hours').value);
  if (!date || !Number.isFinite(hours) || hours <= 0 || hours > 24) return notify('Gib ein Datum und Schlafstunden zwischen 0 und 24 ein.', true);
  const existing = hub.sleepEntries.findIndex((entry) => entry.date === date);
  if (existing >= 0) hub.sleepEntries[existing] = { date, hours };
  else hub.sleepEntries.push({ date, hours });
  saveHub();
  document.querySelector('#hub-sleep-hours').value = '';
  renderSleepSummary();
  notify('Schlafstunden lokal gespeichert.');
}

function sessionKindLabel(kind) {
  return ({ run: 'Lauf', bike: 'Rad', swim: 'Schwimmen', brick: 'Koppel', strength: 'Kraft', recovery: 'Erholung', other: 'Einheit' })[kind] || 'Einheit';
}

function sessionIntensityLabel(intensity) {
  return ({ easy: 'Z2 · ruhig', hard: 'Intensiv', key: 'Schlüssel / Test', technique: 'Technik / Kraft', recovery: 'Erholung' })[intensity] || 'Nicht markiert';
}

function renderKeySessionLink() {
  const output = document.querySelector('#hub-key-session-link');
  if (!output) return;
  const next = getFixedSessions()
    .filter((session) => session.intensity === 'key' && session.date >= localDateKey())
    .sort((a, b) => a.date.localeCompare(b.date))[0];
  output.textContent = next
    ? `Nächster Fokus · ${next.title} · ${formatDate(next.date)}`
    : 'Noch keine Schlüssel-/Testeinheit geplant.';
}

function isBikeTripDate(date) {
  return hub.settings.tripStart && hub.settings.tripEnd && date >= hub.settings.tripStart && date <= hub.settings.tripEnd;
}

function renderWeekGrid() {
  const monday = weekStart(new Date());
  const mondayKey = localDateKey(monday);
  const sundayKey = shiftDate(mondayKey, 6);
  document.querySelector('#hub-planner-week').textContent = `${formatDate(mondayKey, { day: 'numeric', month: 'short' })} – ${formatDate(sundayKey, { day: 'numeric', month: 'short', year: 'numeric' })}`;
  const formDate = document.querySelector('#hub-session-form [name="date"]');
  if (!formDate.value || formDate.value < mondayKey || formDate.value > sundayKey) formDate.value = localDateKey(new Date()) >= mondayKey && localDateKey(new Date()) <= sundayKey ? localDateKey(new Date()) : mondayKey;
  const fixedSessions = getFixedSessions();
  const days = Array.from({ length: 7 }, (_, index) => {
    const date = shiftDate(mondayKey, index);
    const sessions = fixedSessions.filter((session) => String(session.date || '').slice(0, 10) === date);
    const isTripDay = isBikeTripDate(date);
    const rows = sessions.map((session) => {
      const bikeWarning = session.kind === 'bike' && isTripDay;
      const zoneTotal = session.zoneMinutes.reduce((sum, value) => sum + (Number(value) || 0), 0);
      const categoryLabel = session.category === 'competition' ? 'Wettkampf' : sessionKindLabel(session.kind);
      return `<div class="hub-planned-session ${bikeWarning ? 'is-unavailable' : ''} ${session.category === 'competition' ? 'is-competition' : ''}"><button type="button" class="hub-session-open" data-open-plan="${escapeHtml(session.id)}" data-plan-source="${session.source}"><strong>${escapeHtml(session.title)}</strong><small>${categoryLabel} · ${Number(session.duration) || '—'} min · ${sessionIntensityLabel(session.intensity)}</small>${zoneTotal ? `<em>${session.zoneMinutes.map((minutes, zone) => Number(minutes) > 0 ? `Z${zone + 1} ${Number(minutes)}′` : '').filter(Boolean).join(' · ')}</em>` : ''}${bikeWarning ? '<em class="hub-trip-warning">München · kein Rad</em>' : ''}</button><label class="hub-completion-toggle" title="Als absolviert markieren"><input type="checkbox" data-complete-plan="${escapeHtml(session.id)}" data-plan-source="${session.source}" aria-label="${escapeHtml(session.title)} als absolviert markieren"><span aria-hidden="true">✓</span></label></div>`;
    }).join('');
    const dayDate = dateFromKey(date);
    return `<article class="hub-day-card ${isTripDay ? 'is-travel-day' : ''}"><div class="hub-day-heading"><span>${new Intl.DateTimeFormat('de-DE', { weekday: 'short' }).format(dayDate)}</span><strong>${new Intl.DateTimeFormat('de-DE', { day: '2-digit', month: 'short' }).format(dayDate)}</strong></div>${isTripDay ? '<span class="hub-travel-tag">München · kein Rad</span>' : ''}<div class="hub-day-sessions">${rows || '<span class="hub-day-empty">Noch frei</span>'}</div></article>`;
  });
  document.querySelector('#hub-week-grid').innerHTML = days.join('');
  document.querySelectorAll('[data-open-plan]').forEach((button) => button.addEventListener('click', () => openPlanDetail(button.dataset.openPlan, button.dataset.planSource)));
  document.querySelectorAll('[data-complete-plan]').forEach((checkbox) => checkbox.addEventListener('change', () => {
    if (checkbox.checked) completeFixedSession(checkbox.dataset.completePlan, checkbox.dataset.planSource);
  }));
  renderKeySessionLink();
}

function openPlanDetail(id, source) {
  const session = source === 'workout-plan'
    ? getWorkoutStore().plans.find((plan) => plan.id === id)
    : hub.sessions.find((plan) => plan.id === id);
  if (!session) return;
  const kind = source === 'workout-plan' ? planKind(session.type) : session.kind;
  const zones = Array.isArray(session.zoneMinutes) ? session.zoneMinutes.map((value) => Number(value) || 0) : [];
  const zoneTotal = zones.reduce((sum, value) => sum + value, 0);
  const duration = Number(session.duration) || 0;
  const distance = Number(session.distanceMeters) || 0;
  const power = Number(session.averagePower) || 0;
  const categoryLabel = session.category === 'competition' ? 'WETTKAMPF' : sessionKindLabel(kind).toUpperCase();
  document.querySelector('#hub-plan-dialog-kicker').textContent = `${categoryLabel} · ${formatDate(String(session.date || '').slice(0, 10))}`;
  document.querySelector('#hub-plan-dialog-title').textContent = session.title || 'Trainingseinheit';
  document.querySelector('#hub-plan-dialog-meta').textContent = [duration ? `${duration} min` : '', distance ? `${(distance / 1000).toFixed(1)} km` : '', power ? `${Math.round(power)} W` : '', sessionIntensityLabel(source === 'workout-plan' ? planIntensity(session) : session.intensity)].filter(Boolean).join(' · ');
  document.querySelector('#hub-plan-dialog-description').textContent = [session.description, session.intervals ? `Intervalle: ${session.intervals}` : '', session.notes].filter(Boolean).join(' · ') || 'Keine zusätzliche Beschreibung im Trainingsplan.';
  document.querySelector('#hub-plan-zone-summary').textContent = zoneTotal
    ? `Geplante Zonenzeit · ${zoneTotal} min · ${zones.map((value, index) => value > 0 ? `Z${index + 1} ${value}′` : '').filter(Boolean).join(' · ')}`
    : 'Keine Zonenzeiten für diese Einheit hinterlegt.';
  renderPlanZoneChart(zones);
  document.querySelector('#hub-plan-dialog-complete').dataset.planId = id;
  document.querySelector('#hub-plan-dialog-complete').dataset.planSource = source;
  document.querySelector('#hub-plan-dialog').showModal();
}

function renderPlanZoneChart(zones) {
  const chart = document.querySelector('#hub-plan-zone-chart');
  const axis = document.querySelector('#hub-plan-zone-axis');
  const max = Math.max(10, Math.ceil(Math.max(...zones, 0) / 5) * 5);
  if (!zones.some((value) => value > 0)) {
    chart.innerHTML = '<div class="hub-zone-empty">Zonenwerte erscheinen hier nach CSV-Import mit zone1–zone5.</div>';
    axis.innerHTML = '';
    return;
  }
  chart.innerHTML = zones.map((minutes, index) => `<div class="hub-zone-row"><span class="hub-zone-y-label">Z${index + 1}</span><div class="hub-zone-track"><span class="hub-zone-bar" style="width:${Math.min(100, minutes / max * 100)}%"></span></div><b>${minutes}′</b></div>`).join('');
  axis.innerHTML = [0, .25, .5, .75, 1].map((fraction) => `<span>${Math.round(max * fraction)}</span>`).join('');
}

function completeFixedSession(id, source) {
  if (source === 'workout-plan' && typeof window.completePlan === 'function') {
    window.completePlan(id);
  } else {
    const session = hub.sessions.find((item) => item.id === id);
    if (!session) return;
    updateWorkoutStore((store) => {
      store.activities.unshift({
        id: session.id, source: 'plan', title: session.title, type: session.type || session.kind,
        date: session.date, duration: Number(session.duration) || 0, zoneMinutes: session.zoneMinutes || null,
        description: session.description || '', intensity: session.intensity || '', averageHeartRate: null,
      });
    });
    hub.sessions = hub.sessions.filter((item) => item.id !== id);
    saveHub();
  }
  const dialog = document.querySelector('#hub-plan-dialog');
  if (dialog.open) dialog.close();
  hub = loadHub();
  renderHub();
  notify('Einheit als absolviert gespeichert.');
}

function renderLogOptions() {
  const select = document.querySelector('#hub-log-activity');
  const activities = getWorkoutStore().activities.slice().sort((a, b) => String(b.date || '').localeCompare(String(a.date || ''))).slice(0, 40);
  const selected = select.value;
  select.innerHTML = activities.length
    ? `<option value="">Training auswählen</option>${activities.map((activity) => `<option value="${escapeHtml(activity.id)}">${escapeHtml(activity.title || sessionKindLabel(activity.type))} · ${formatDate(String(activity.date || '').slice(0, 10))}</option>`).join('')}`
    : '<option value="">Noch keine abgeschlossenen Einheiten</option>';
  if (activities.some((activity) => activity.id === selected)) select.value = selected;
  select.disabled = activities.length === 0;
  document.querySelector('#hub-log-form button[type="submit"]').disabled = activities.length === 0;
  document.querySelector('#hub-log-hint').textContent = activities.length ? 'RPE, Körperfeedback, Fueling und Materialnotizen bleiben lokal.' : 'Erst eine Einheit im Trainingslog abschließen, dann hier ergänzen.';
}

function renderLogHistory() {
  const historyList = document.querySelector('#hub-log-history');
  const activities = new Map(getWorkoutStore().activities.map((activity) => [activity.id, activity]));
  const logs = hub.logs.slice().sort((a, b) => b.savedAt - a.savedAt).slice(0, 5);
  historyList.innerHTML = logs.length ? logs.map((log) => {
    const activity = activities.get(log.activityId);
    const details = [log.rpe ? `RPE ${log.rpe}` : '', log.toeFeedback !== null ? `Zeh ${log.toeFeedback}/10` : '', log.legFreshness !== null ? `Beine ${log.legFreshness}/10` : '', log.sleep ? `Schlaf ${log.sleep}/5` : ''].filter(Boolean).join(' · ');
    const notes = [log.fueling, log.maintenance].filter(Boolean).map(escapeHtml).join(' · ');
    return `<article class="hub-log-entry"><div><strong>${escapeHtml(activity?.title || 'Training')}</strong><small>${formatDate(String(activity?.date || '').slice(0, 10))}${details ? ` · ${details}` : ''}</small>${notes ? `<small>${notes}</small>` : ''}</div><span>${log.power ? `${log.power} W` : log.heartRate ? `${log.heartRate} bpm` : ''}</span></article>`;
  }).join('') : '';
}

function renderHub() {
  renderBlock();
  renderSettings();
  renderWeekGrid();
  renderLogOptions();
  renderLogHistory();
  renderSleepSummary();
  renderTrainingHours();
  setHubTab(activeHubTab);
}

function handleSettingInput(event) {
  const input = event.target;
  if (input.matches('[data-setting]')) {
    const value = input.type === 'number' && input.value !== '' ? Number(input.value) : input.value;
    hub.settings[input.dataset.setting] = value;
    saveHub();
  }
}

function handleSettingChange(event) {
  const input = event.target;
  if (['#hub-block-type', '#hub-block-start', '#hub-trip-start', '#hub-trip-end'].includes(`#${input.id}`)) {
    const settingName = { 'hub-block-type': 'blockType', 'hub-block-start': 'blockStart', 'hub-trip-start': 'tripStart', 'hub-trip-end': 'tripEnd' }[input.id];
    hub.settings[settingName] = input.value;
    saveHub(); renderBlock(); renderWeekGrid();
  }
}

function initializeHub() {
  const nav = document.querySelector('[data-hub-view]');
  nav.addEventListener('click', openHub);
  document.querySelectorAll('[data-view]').forEach((button) => button.addEventListener('click', () => nav.classList.remove('is-active')));
  document.querySelectorAll('[data-hub-tab]').forEach((button) => button.addEventListener('click', () => setHubTab(button.dataset.hubTab)));
  setHubTab(activeHubTab);
  document.querySelector('#hub-sleep-save').addEventListener('click', saveSleepEntry);
  document.querySelector('#hub-sleep-date').value = localDateKey();
  const hoursDialog = document.querySelector('#hub-hours-dialog');
  document.querySelector('#hub-hours-card').addEventListener('click', () => { renderTrainingHours(); hoursDialog.showModal(); });
  document.querySelector('#hub-hours-dialog-close').addEventListener('click', () => hoursDialog.close());
  document.querySelector('#hub-hours-dialog-done').addEventListener('click', () => hoursDialog.close());
  hoursDialog.addEventListener('click', (event) => { if (event.target === hoursDialog) hoursDialog.close(); });
  document.querySelector('#hub-session-form').addEventListener('submit', (event) => {
    event.preventDefault();
    const formData = new FormData(event.currentTarget);
    const title = String(formData.get('title') || '').trim();
    if (!title) return;
    const kind = String(formData.get('kind') || 'other');
    const type = ({ run: 'Run', bike: 'Ride', swim: 'Swim', brick: 'Triathlon', strength: 'WeightTraining', recovery: 'Recovery', other: 'Other' })[kind] || 'Other';
    const zoneMinutes = [1, 2, 3, 4, 5].map((zone) => Number(formData.get(`zone${zone}`)) || 0);
    updateWorkoutStore((store) => store.plans.push({
      id: crypto.randomUUID(), title, date: String(formData.get('date') || ''), type,
      category: String(formData.get('category') || 'training'),
      intensity: String(formData.get('intensity') || ''), duration: Number(formData.get('duration')) || 0,
      description: String(formData.get('description') || '').trim(), intervals: String(formData.get('intervals') || '').trim(),
      notes: String(formData.get('notes') || '').trim(),
      distanceMeters: (Number(formData.get('distance')) || 0) * (formData.get('distanceUnit') === 'm' ? 1 : 1000),
      distanceUnit: String(formData.get('distanceUnit') || 'km'),
      averagePower: Number(formData.get('averagePower')) || null,
      averageHeartRate: Number(formData.get('averageHeartRate')) || null,
      zoneMinutes: zoneMinutes.some(Boolean) ? zoneMinutes : null,
    }));
    event.currentTarget.reset();
    renderHub();
    notify('Einheit im Wochenplan gespeichert.');
  });
  document.querySelectorAll('[data-week-shift]').forEach((button) => button.addEventListener('click', () => {
    weekOffset += Number(button.dataset.weekShift);
    renderWeekGrid();
  }));
  document.querySelectorAll('[data-setting]').forEach((input) => {
    input.addEventListener('input', handleSettingInput);
    input.addEventListener('change', handleSettingInput);
  });
  document.querySelectorAll('#hub-block-type, #hub-block-start, #hub-trip-start, #hub-trip-end').forEach((input) => input.addEventListener('change', handleSettingChange));
  document.querySelector('#hub-log-form').addEventListener('submit', (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const formData = new FormData(form);
    const activityId = String(formData.get('activityId') || '');
    if (!activityId) return notify('Wähle zuerst eine absolvierte Einheit aus.', true);
    const numberOrNull = (field) => formData.get(field) === '' ? null : Number(formData.get(field));
    const log = {
      activityId, rpe: numberOrNull('rpe'), heartRate: numberOrNull('heartRate'), power: numberOrNull('power'),
      toeFeedback: numberOrNull('toeFeedback'), legFreshness: numberOrNull('legFreshness'), sleep: String(formData.get('sleep') || ''),
      intensity: String(formData.get('intensity') || ''), fueling: String(formData.get('fueling') || '').trim(),
      maintenance: String(formData.get('maintenance') || '').trim(), savedAt: Date.now(),
    };
    const existing = hub.logs.findIndex((item) => item.activityId === activityId);
    if (existing >= 0) hub.logs[existing] = log;
    else hub.logs.unshift(log);
    saveHub();
    renderLogHistory(); renderTrainingHours();
    notify('Post-Workout-Log lokal gespeichert.');
  });
  const planDialog = document.querySelector('#hub-plan-dialog');
  document.querySelector('#hub-plan-dialog-close').addEventListener('click', () => planDialog.close());
  document.querySelector('#hub-plan-dialog-cancel').addEventListener('click', () => planDialog.close());
  document.querySelector('#hub-plan-dialog-complete').addEventListener('click', (event) => {
    completeFixedSession(event.currentTarget.dataset.planId, event.currentTarget.dataset.planSource);
  });
  planDialog.addEventListener('click', (event) => { if (event.target === planDialog) planDialog.close(); });
  window.addEventListener('storage', (event) => {
    if (event.key === HUB_KEY || event.key === WORKOUT_KEY) {
      hub = loadHub();
      if (document.querySelector('#training-hub-view').classList.contains('is-visible')) renderHub();
    }
  });
  window.addEventListener('a-training:workouts-updated', () => {
    hub = loadHub();
    if (document.querySelector('#training-hub-view').classList.contains('is-visible')) renderHub();
  });
  window.addEventListener('focus', () => {
    if (document.querySelector('#training-hub-view').classList.contains('is-visible')) {
      hub = loadHub(); renderLogOptions(); renderLogHistory(); renderSleepSummary(); renderTrainingHours();
    }
  });
  document.addEventListener('training-hub:open', openHub);
  window.addEventListener('hashchange', () => { if (location.hash === '#training-hub') openHub(); });
  renderHub();
  if (!location.hash || location.hash === '#dashboard' || location.hash === '#training-hub') openHub();
}

initializeHub();
