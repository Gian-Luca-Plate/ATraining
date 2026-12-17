const STORE_KEY = 'paceform.v1';
const zoneColors = ['var(--zone-1)', 'var(--zone-2)', 'var(--zone-3)', 'var(--zone-4)', 'var(--zone-5)'];
const zoneNames = ['Zone 1', 'Zone 2', 'Zone 3', 'Zone 4', 'Zone 5'];
const sportNames = {
  Run: 'Laufen', VirtualRun: 'Laufen', TrailRun: 'Trailrun', Ride: 'Radfahren', VirtualRide: 'Radfahren',
  Swim: 'Schwimmen', WeightTraining: 'Krafttraining', Workout: 'Workout', Walk: 'Gehen', Hike: 'Wandern',
  Yoga: 'Yoga', Triathlon: 'Triathlon', Rowing: 'Rudern', Elliptical: 'Crosstrainer', Other: 'Sonstiges',
};

function readStore() {
  try {
    return { activities: [], plans: [], templates: [], activeWorkout: null, ...JSON.parse(localStorage.getItem(STORE_KEY) || '{}') };
  } catch {
    return { activities: [], plans: [], templates: [], activeWorkout: null };
  }
}

let store = readStore();
let exercises = [];
let toastTimer;
let workoutTimerInterval;
let status = { connected: false, configured: false };

function persist() {
  localStorage.setItem(STORE_KEY, JSON.stringify(store));
}

function escapeHtml(value = '') {
  return String(value).replace(/[&<>"']/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);
}

function prettySport(type = '') {
  if (sportNames[type]) return sportNames[type];
  const clean = type.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/_/g, ' ');
  return clean ? clean.charAt(0).toUpperCase() + clean.slice(1).toLowerCase() : 'Training';
}

function formatDate(value, options = { day: '2-digit', month: 'short' }) {
  if (!value) return '—';
  const date = new Date(value.length === 10 ? `${value}T12:00:00` : value);
  return Number.isNaN(date.getTime()) ? value : new Intl.DateTimeFormat('de-DE', options).format(date);
}

function activityDistanceMeters(activity) {
  if (Number.isFinite(Number(activity.distanceMeters))) return Number(activity.distanceMeters);
  const distance = Number(activity.distance) || 0;
  return activity.source === 'strava' ? distance : distance * 1000;
}

function formatActivityDistance(activity) {
  const meters = activityDistanceMeters(activity);
  if (meters <= 0) return '—';
  return activity.distanceUnit === 'm' ? `${Math.round(meters)} m` : `${(meters / 1000).toFixed(1)} km`;
}

function formatPace(seconds) {
  const rounded = Math.round(seconds);
  return `${Math.floor(rounded / 60)}:${String(rounded % 60).padStart(2, '0')}`;
}

function averageMetric(type, durationMinutes, distanceMeters, speedUnit = 'km/h') {
  if (!durationMinutes || !distanceMeters) return '';
  const metersPerSecond = distanceMeters / (durationMinutes * 60);
  if (type === 'Swim') {
    return `${metersPerSecond.toFixed(2)} m/s · ${formatPace((durationMinutes * 60 / distanceMeters) * 100)} / 100 m`;
  }
  if (['Run', 'VirtualRun', 'TrailRun', 'Hike'].includes(type)) {
    return `${formatPace((durationMinutes * 60) / (distanceMeters / 1000))} min/km`;
  }
  if (['Ride', 'VirtualRide'].includes(type)) {
    return speedUnit === 'm/s' ? `${metersPerSecond.toFixed(2)} m/s` : `${(metersPerSecond * 3.6).toFixed(1)} km/h`;
  }
  return `${(metersPerSecond * 3.6).toFixed(1)} km/h`;
}

function activityMetric(activity) {
  if (activity.segments?.length) {
    return activity.segments.map((segment) => {
      const metric = averageMetric(segment.type, segment.duration, segment.distanceMeters, segment.speedUnit);
      const power = Number(segment.averagePower) > 0 ? `${Math.round(segment.averagePower)} W` : '';
      const details = [metric, power].filter(Boolean).join(' · ');
      return details ? `${prettySport(segment.type)}: ${details}` : '';
    }).filter(Boolean).join(' · ') || '—';
  }
  const metric = averageMetric(activity.type, activity.duration, activityDistanceMeters(activity), activity.speedUnit);
  const power = Number(activity.averagePower) > 0 ? `${Math.round(activity.averagePower)} W` : '';
  return [metric, power].filter(Boolean).join(' · ') || '—';
}

function renderWorkoutTimer() {
  const activeWorkout = store.activeWorkout;
  if (!activeWorkout) return;
  const elapsedSeconds = Math.max(0, Math.floor((Date.now() - activeWorkout.startedAt) / 1000));
  const hours = String(Math.floor(elapsedSeconds / 3600)).padStart(2, '0');
  const minutes = String(Math.floor((elapsedSeconds % 3600) / 60)).padStart(2, '0');
  const seconds = String(elapsedSeconds % 60).padStart(2, '0');
  document.querySelector('#workout-timer').textContent = `${hours}:${minutes}:${seconds}`;
}

function renderWorkoutControls() {
  const active = Boolean(store.activeWorkout);
  document.querySelector('#workout-clock').hidden = !active;
  document.querySelector('#manual-duration-field').hidden = active;
  document.querySelector('#start-workout').hidden = active;
  document.querySelector('#save-workout').hidden = !active;
  document.querySelector('#save-template').hidden = active;
}

function showToast(message, isError = false) {
  const toast = document.querySelector('#toast');
  toast.textContent = message;
  toast.classList.toggle('is-error', isError);
  toast.classList.add('is-visible');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove('is-visible'), 3500);
}

function setView(name) {
  if (name === 'dashboard') {
    document.dispatchEvent(new Event('training-hub:open'));
    return;
  }
  document.querySelectorAll('.view').forEach((view) => view.classList.toggle('is-visible', view.id === `${name}-view`));
  document.querySelectorAll('.nav-link').forEach((button) => button.classList.toggle('is-active', button.dataset.view === name));
  document.querySelector('#page-crumb').textContent = { strength: 'KRAFT-TRACKER', endurance: 'AUSDAUER-TRACKER', plan: 'CSV-TRAININGSPLAN' }[name];
  history.replaceState(null, '', `#${name}`);
  if (name === 'strength') renderStrength();
  if (name === 'plan') renderPlan();
}

function getActivities() {
  return [...store.activities].sort((a, b) => new Date(b.date || 0) - new Date(a.date || 0));
}

function renderUpcomingPlan() {
  const panel = document.querySelector('#upcoming-panel');
  const today = new Date().toISOString().slice(0, 10);
  const nextPlan = store.plans
    .filter((plan) => !plan.date || plan.date >= today)
    .sort((a, b) => String(a.date || '').localeCompare(String(b.date || '')))[0];
  panel.hidden = !nextPlan;
  if (!nextPlan) return;

  document.querySelector('#upcoming-date-label').textContent = nextPlan.date
    ? formatDate(nextPlan.date, { weekday: 'short', day: '2-digit', month: 'short' })
    : 'Datum offen';
  document.querySelector('#upcoming-title').textContent = nextPlan.title || prettySport(nextPlan.type || 'Training');
  document.querySelector('#upcoming-meta').textContent = `${prettySport(nextPlan.type || '')} · ${Number(nextPlan.duration) ? `${Number(nextPlan.duration)} min` : 'Dauer offen'}`;
  const zones = (nextPlan.zoneMinutes || [])
    .map((minutes, index) => Number(minutes) > 0 ? `Z${index + 1} ${Number(minutes)}′` : '')
    .filter(Boolean);
  document.querySelector('#upcoming-zones').textContent = zones.length ? `Zonen · ${zones.join(' · ')}` : 'Zonen noch nicht eingeplant';
}

function renderDashboard() {
  renderUpcomingPlan();
  const activities = getActivities();
  const totalMinutes = activities.reduce((sum, item) => sum + (Number(item.duration) || 0), 0);
  const month = new Date().toISOString().slice(0, 7);
  const sports = new Set(activities.filter((item) => String(item.date || '').slice(0, 7) === month).map((item) => prettySport(item.type)));
  document.querySelector('#stat-count').textContent = activities.length;
  document.querySelector('#stat-hours').innerHTML = `${Math.floor(totalMinutes / 60)} <small>h</small>`;
  document.querySelector('#stat-minutes').textContent = `${totalMinutes % 60} Minuten im Training`;
  document.querySelector('#stat-sports').textContent = sports.size;
  document.querySelector('#activity-total').textContent = `${activities.length} ${activities.length === 1 ? 'Einheit' : 'Einheiten'}`;

  const recentActivities = activities.slice(0, 7);
  const zoneTotals = Array.from({ length: 5 }, () => 0);
  recentActivities.forEach((activity) => {
    if (!Array.isArray(activity.zoneMinutes)) return;
    activity.zoneMinutes.forEach((minutes, index) => {
      if (index < zoneTotals.length) zoneTotals[index] += Number(minutes) || 0;
    });
  });
  document.querySelector('#zone-period-label').textContent = `Summe · letzte ${recentActivities.length} ${recentActivities.length === 1 ? 'Einheit' : 'Einheiten'}`;
  const chart = document.querySelector('#zone-chart');
  if (!zoneTotals.some((value) => value > 0)) {
    const emptyMessage = recentActivities.length === 1
      ? 'In der letzten Einheit liegen keine Herzfrequenz-Zonen vor.'
      : recentActivities.length
        ? `In den letzten ${recentActivities.length} Einheiten liegen keine Herzfrequenz-Zonen vor.`
        : 'Noch keine Zonenwerte vorhanden.';
    chart.innerHTML = `<div class="chart-empty">${emptyMessage}</div>`;
    document.querySelector('#chart-axis').innerHTML = '';
  } else {
    const max = Math.max(10, Math.ceil(Math.max(...zoneTotals) / 5) * 5);
    chart.innerHTML = zoneNames.map((name, index) => {
      const value = zoneTotals[index];
      return `<div class="chart-row"><span class="chart-row-label">${name}</span><div class="chart-track"><span class="chart-segment" title="${name} · ${value.toFixed(1)} min" style="width:${value / max * 100}%;background:${zoneColors[index]}"></span></div><span class="chart-row-total">${value.toFixed(1)}′</span></div>`;
    }).join('');
    document.querySelector('#chart-axis').innerHTML = [0, .25, .5, .75, 1].map((fraction) => `<span>${Math.round(max * fraction)}</span>`).join('');
  }

  const tbody = document.querySelector('#activity-list');
  tbody.innerHTML = activities.slice(0, 15).map((item) => {
    const sport = prettySport(item.type);
    const mark = ({ Laufen: '↗', Radfahren: '⌁', Schwimmen: '≈', Krafttraining: '⊞', Triathlon: '△' })[sport] || '·';
    return `<tr><td class="activity-name" data-label="Training"><span class="sport-mark">${mark}</span>${escapeHtml(item.title || sport)}</td><td class="sport-tag" data-label="Sportart">${escapeHtml(sport)}</td><td data-label="Datum">${formatDate(item.date)}</td><td data-label="Dauer">${Math.round(Number(item.duration) || 0)} min</td><td data-label="Distanz">${formatActivityDistance(item)}</td><td data-label="Ø Tempo / Speed">${escapeHtml(activityMetric(item))}</td><td data-label="Herzfrequenz">${item.averageHeartRate ? `${Math.round(item.averageHeartRate)} bpm` : '—'}</td></tr>`;
  }).join('');
  document.querySelector('#activity-empty').hidden = activities.length > 0;
}

function newExercise(name = '') {
  return { id: crypto.randomUUID(), name, sets: [{ weight: '', reps: '' }] };
}

function renderExerciseEditor() {
  const list = document.querySelector('#exercise-list');
  document.querySelector('#exercise-count').textContent = `${exercises.length} ${exercises.length === 1 ? 'Übung' : 'Übungen'}`;
  list.innerHTML = exercises.map((exercise, exerciseIndex) => `<article class="exercise-card" data-exercise="${exercise.id}">
    <div class="exercise-top"><span class="exercise-number">${String(exerciseIndex + 1).padStart(2, '0')}</span><input class="exercise-name" aria-label="Übungsname" placeholder="Übungsname, z. B. Kniebeuge" value="${escapeHtml(exercise.name)}"><button class="remove-exercise" data-remove-exercise="${exercise.id}" title="Übung entfernen" aria-label="Übung entfernen">×</button></div>
    <div class="set-labels"><span>SATZ</span><span>GEWICHT · KG</span><span>WIEDERHOLUNGEN</span><span></span></div>
    ${exercise.sets.map((set, setIndex) => `<div class="set-row"><span class="set-index">${setIndex + 1}</span><input class="set-input" type="number" min="0" step="0.5" inputmode="decimal" aria-label="Gewicht in Kilogramm" placeholder="0" value="${escapeHtml(set.weight)}" data-set-field="weight" data-set-index="${setIndex}"><input class="set-input" type="number" min="0" step="1" inputmode="numeric" aria-label="Wiederholungen" placeholder="0" value="${escapeHtml(set.reps)}" data-set-field="reps" data-set-index="${setIndex}"><button class="remove-set" data-remove-set="${exercise.id}" data-set-index="${setIndex}" title="Satz entfernen" aria-label="Satz entfernen">×</button></div>`).join('')}
    <button class="add-set" data-add-set="${exercise.id}"><span>＋</span> Satz hinzufügen</button></article>`).join('');

  list.querySelectorAll('.exercise-name').forEach((input) => input.addEventListener('input', () => {
    const exercise = exercises.find((item) => item.id === input.closest('.exercise-card').dataset.exercise);
    exercise.name = input.value;
    saveDraft();
  }));
  list.querySelectorAll('.set-input').forEach((input) => input.addEventListener('input', () => {
    const exercise = exercises.find((item) => item.id === input.closest('.exercise-card').dataset.exercise);
    exercise.sets[Number(input.dataset.setIndex)][input.dataset.setField] = input.value;
    saveDraft();
  }));
  list.querySelectorAll('[data-add-set]').forEach((button) => button.addEventListener('click', () => {
    const exercise = exercises.find((item) => item.id === button.dataset.addSet);
    exercise.sets.push({ weight: '', reps: '' });
    saveDraft(); renderExerciseEditor();
  }));
  list.querySelectorAll('[data-remove-set]').forEach((button) => button.addEventListener('click', () => {
    const exercise = exercises.find((item) => item.id === button.dataset.removeSet);
    if (exercise.sets.length === 1) return showToast('Mindestens ein Satz pro Übung bleibt bestehen.');
    exercise.sets.splice(Number(button.dataset.setIndex), 1);
    saveDraft(); renderExerciseEditor();
  }));
  list.querySelectorAll('[data-remove-exercise]').forEach((button) => button.addEventListener('click', () => {
    exercises = exercises.filter((item) => item.id !== button.dataset.removeExercise);
    saveDraft(); renderExerciseEditor();
  }));
}

function saveDraft() {
  const draft = { name: document.querySelector('#session-name').value, date: document.querySelector('#session-date').value, duration: document.querySelector('#session-duration').value, exercises };
  if (store.activeWorkout) {
    store.activeWorkout.title = draft.name;
    store.activeWorkout.date = draft.date;
    store.activeWorkout.exercises = exercises;
    persist();
  } else {
    localStorage.setItem(`${STORE_KEY}.draft`, JSON.stringify(draft));
  }
  document.querySelector('#save-state').textContent = 'Gespeichert';
}

function renderStrength() {
  const templates = document.querySelector('#workout-template-list');
  templates.innerHTML = store.templates.length ? store.templates.map((template) => `<div class="workout-template-row"><div><strong>${escapeHtml(template.title)}</strong><small>${template.exercises.length} Übungen · ${template.exercises.reduce((total, exercise) => total + exercise.sets.length, 0)} Sätze</small></div><button class="button button-dark" data-start-template="${escapeHtml(template.id)}" ${store.activeWorkout ? 'disabled' : ''}>Starten <span>▶</span></button><button class="remove-template" data-remove-template="${escapeHtml(template.id)}" aria-label="Vorlage ${escapeHtml(template.title)} löschen" title="Vorlage löschen" ${store.activeWorkout ? 'disabled' : ''}>×</button></div>`).join('') : '<div class="recent-empty">Speichere eine Übungsauswahl als Vorlage.</div>';
  templates.querySelectorAll('[data-start-template]').forEach((button) => button.addEventListener('click', () => startWorkout(button.dataset.startTemplate)));
  templates.querySelectorAll('[data-remove-template]').forEach((button) => button.addEventListener('click', () => {
    store.templates = store.templates.filter((template) => template.id !== button.dataset.removeTemplate);
    persist(); renderStrength();
  }));
  const recent = store.activities.filter((item) => item.source === 'strength').slice(0, 4);
  document.querySelector('#recent-strength-list').innerHTML = recent.length ? recent.map((item) => {
    const details = (item.exercises || []).map((exercise) => {
      const sets = (exercise.sets || []).map((set) => `${set.weight} kg × ${set.reps}`).join(', ');
      return sets ? `${escapeHtml(exercise.name)}: ${sets}` : escapeHtml(exercise.name);
    }).join(' · ');
    return `<div class="recent-lift"><div><strong>${escapeHtml(item.title)}</strong><small>${formatDate(item.date)} · ${item.exerciseCount} Übungen</small>${details ? `<small class="lift-details">${details}</small>` : ''}</div><b>${item.duration}′</b></div>`;
  }).join('') : '<div class="recent-empty">Abgeschlossene Einheiten tauchen hier auf.</div>';
}

function finishWorkout() {
  const completedExercises = exercises.map((exercise) => ({
    name: exercise.name.trim() || 'Übung',
    sets: exercise.sets.filter((set) => set.weight !== '' || set.reps !== '').map((set) => ({ weight: Number(set.weight) || 0, reps: Number(set.reps) || 0 })),
  }));
  if (!completedExercises.length || !completedExercises.some((exercise) => exercise.sets.length)) return showToast('Füge mindestens eine Übung mit einem Satz hinzu.', true);
  const activeWorkout = store.activeWorkout;
  const duration = activeWorkout
    ? Math.max(1, Math.round((Date.now() - activeWorkout.startedAt) / 60_000))
    : Number(document.querySelector('#session-duration').value) || 0;
  const activity = {
    id: crypto.randomUUID(), source: 'strength', title: document.querySelector('#session-name').value.trim() || 'Krafttraining',
    type: 'WeightTraining', date: document.querySelector('#session-date').value || new Date().toISOString().slice(0, 10),
    duration, exercises: completedExercises,
    exerciseCount: completedExercises.length, zoneMinutes: null,
  };
  store.activities.unshift(activity);
  store.activeWorkout = null;
  persist();
  localStorage.removeItem(`${STORE_KEY}.draft`);
  clearInterval(workoutTimerInterval);
  workoutTimerInterval = null;
  exercises = [];
  document.querySelector('#session-name').value = 'Krafttraining';
  document.querySelector('#session-date').value = new Date().toISOString().slice(0, 10);
  document.querySelector('#session-duration').value = '60';
  renderExerciseEditor(); renderStrength(); renderDashboard(); renderWorkoutControls();
  showToast('Krafteinheit gespeichert. Gute Arbeit.');
}

function saveWorkoutTemplate() {
  const title = document.querySelector('#session-name').value.trim() || 'Mein Workout';
  if (!exercises.length) return showToast('Füge erst mindestens eine Übung hinzu.', true);
  store.templates.unshift({
    id: crypto.randomUUID(),
    title,
    exercises: exercises.map((exercise) => ({
      name: exercise.name.trim() || 'Übung',
      sets: exercise.sets.map(() => ({ weight: '', reps: '' })),
    })),
  });
  persist();
  renderStrength();
  showToast(`Vorlage „${title}“ gespeichert.`);
}

function startWorkout(templateId = '') {
  if (store.activeWorkout) return;
  const template = store.templates.find((item) => item.id === templateId);
  const sourceExercises = template ? template.exercises : exercises;
  if (!sourceExercises.length) return showToast('Füge Übungen hinzu oder wähle eine Workout-Vorlage.', true);
  exercises = sourceExercises.map((exercise) => ({
    id: crypto.randomUUID(),
    name: exercise.name,
    sets: (exercise.sets.length ? exercise.sets : [{}]).map(() => ({ weight: '', reps: '' })),
  }));
  const title = template?.title || document.querySelector('#session-name').value.trim() || 'Krafttraining';
  document.querySelector('#session-name').value = title;
  document.querySelector('#session-date').value = new Date().toISOString().slice(0, 10);
  store.activeWorkout = { title, startedAt: Date.now(), exercises };
  persist();
  localStorage.removeItem(`${STORE_KEY}.draft`);
  renderExerciseEditor();
  renderWorkoutControls();
  renderStrength();
  renderWorkoutTimer();
  workoutTimerInterval = setInterval(renderWorkoutTimer, 1000);
  showToast(`„${title}“ läuft. Deine Zeit wird gemessen.`);
}

function distanceToMeters(value, unit) {
  return (Number(value) || 0) * (unit === 'km' ? 1000 : 1);
}

function updateEndurancePreview() {
  const type = document.querySelector('#endurance-type').value;
  if (type === 'Triathlon') {
    let totalDuration = 0;
    let totalDistance = 0;
    document.querySelectorAll('.triathlon-leg').forEach((leg) => {
      const legType = leg.dataset.triLeg;
      const duration = Number(leg.querySelector('[data-leg-duration]').value) || 0;
      const distance = distanceToMeters(leg.querySelector('[data-leg-distance]').value, leg.querySelector('[data-leg-unit]').value);
      totalDuration += duration;
      totalDistance += distance;
      const speedUnit = legType === 'Ride' ? leg.querySelector('[data-tri-speed-unit]').value : 'km/h';
      const power = legType === 'Ride' ? Number(leg.querySelector('[data-tri-power]').value) || 0 : 0;
      const metric = [averageMetric(legType, duration, distance, speedUnit), power ? `${Math.round(power)} W` : ''].filter(Boolean).join(' · ');
      document.querySelector(`#tri-${legType.toLowerCase()}-preview`).textContent = metric || (legType === 'Ride' ? 'Ø-Geschwindigkeit erscheint nach Eingabe.' : 'Ø-Tempo erscheint nach Eingabe.');
    });
    const timeLabel = totalDuration ? `${Math.floor(totalDuration / 60)} h ${totalDuration % 60} min` : '—';
    const distanceLabel = totalDistance ? `${(totalDistance / 1000).toFixed(2)} km` : '—';
    document.querySelector('#triathlon-summary').textContent = `Gesamt · ${timeLabel} · ${distanceLabel}`;
    return;
  }

  const duration = Number(document.querySelector('#endurance-duration').value) || 0;
  const distance = distanceToMeters(document.querySelector('#endurance-distance').value, document.querySelector('#endurance-distance-unit').value);
  const power = Number(document.querySelector('#endurance-power').value) || 0;
  const metric = [averageMetric(type, duration, distance, document.querySelector('#endurance-speed-unit').value), power ? `${Math.round(power)} W` : ''].filter(Boolean).join(' · ');
  document.querySelector('#endurance-metric-preview').textContent = metric || 'Tempo wird aus Zeit und Distanz berechnet.';
}

function updateEnduranceMode() {
  const isTriathlon = document.querySelector('#endurance-type').value === 'Triathlon';
  document.querySelector('#single-endurance-fields').hidden = isTriathlon;
  document.querySelector('#triathlon-fields').hidden = !isTriathlon;
  document.querySelector('#endurance-duration').required = !isTriathlon;
  document.querySelectorAll('[data-leg-duration], [data-leg-distance]').forEach((input) => { input.required = isTriathlon; });
  document.querySelector('#endurance-speed-field').hidden = document.querySelector('#endurance-type').value !== 'Ride';
  document.querySelector('#endurance-power-field').hidden = document.querySelector('#endurance-type').value !== 'Ride';
  updateEndurancePreview();
}

function finishEnduranceWorkout(event) {
  event.preventDefault();
  const type = document.querySelector('#endurance-type').value;
  const isTriathlon = type === 'Triathlon';
  const segments = isTriathlon ? [...document.querySelectorAll('.triathlon-leg')].map((leg) => ({
    type: leg.dataset.triLeg,
    duration: Number(leg.querySelector('[data-leg-duration]').value) || 0,
    distanceMeters: distanceToMeters(leg.querySelector('[data-leg-distance]').value, leg.querySelector('[data-leg-unit]').value),
    speedUnit: leg.dataset.triLeg === 'Ride' ? leg.querySelector('[data-tri-speed-unit]').value : 'km/h',
    averagePower: leg.dataset.triLeg === 'Ride' ? Number(leg.querySelector('[data-tri-power]').value) || null : null,
  })) : null;
  const zoneMinutes = [...document.querySelectorAll('[data-manual-zone]')].map((input) => Number(input.value) || 0);
  const distanceUnit = document.querySelector('#endurance-distance-unit').value;
  const distanceMeters = isTriathlon
    ? segments.reduce((sum, segment) => sum + segment.distanceMeters, 0)
    : distanceToMeters(document.querySelector('#endurance-distance').value, distanceUnit);
  const duration = isTriathlon
    ? segments.reduce((sum, segment) => sum + segment.duration, 0)
    : Number(document.querySelector('#endurance-duration').value);
  const activity = {
    id: crypto.randomUUID(), source: 'manual',
    title: document.querySelector('#endurance-name').value.trim() || (isTriathlon ? 'Triathlon' : 'Ausdauertraining'),
    type, date: document.querySelector('#endurance-date').value, duration,
    distanceMeters, distanceUnit: isTriathlon ? 'km' : distanceUnit,
    speedUnit: document.querySelector('#endurance-speed-unit').value,
    averagePower: isTriathlon ? null : Number(document.querySelector('#endurance-power').value) || null,
    segments,
    averageHeartRate: Number(document.querySelector('#endurance-heart-rate').value) || null,
    zoneMinutes: zoneMinutes.some((value) => value > 0) ? zoneMinutes : null,
  };
  store.activities.unshift(activity);
  persist();
  document.querySelector('#endurance-form').reset();
  document.querySelector('#endurance-name').value = 'Ausdauertraining';
  document.querySelector('#endurance-date').value = new Date().toISOString().slice(0, 10);
  document.querySelector('#endurance-type').value = 'Run';
  document.querySelector('#endurance-distance-unit').value = 'km';
  document.querySelector('#endurance-speed-unit').value = 'km/h';
  updateEnduranceMode();
  renderDashboard();
  setView('dashboard');
  showToast('Ausdauereinheit gespeichert.');
}

function renderPlan() {
  const plans = [...store.plans].sort((a, b) => String(a.date).localeCompare(String(b.date)));
  document.querySelector('#plan-count').textContent = `${plans.length} geplante ${plans.length === 1 ? 'Einheit' : 'Einheiten'}`;
  document.querySelector('#plan-total').textContent = plans.length;
  document.querySelector('#clear-plan').disabled = plans.length === 0;
  document.querySelector('#plan-list').innerHTML = plans.length ? plans.map((plan) => `<div class="plan-row"><input class="plan-completion" type="checkbox" data-complete-plan="${escapeHtml(plan.id)}" aria-label="Als absolviert markieren: ${escapeHtml(plan.title || prettySport(plan.type))}"><span class="plan-date">${formatDate(plan.date)}</span><span class="plan-main"><strong>${escapeHtml(plan.title || prettySport(plan.type))}</strong><small>${Number(plan.duration) ? `${Number(plan.duration)} min` : 'Dauer offen'}${plan.notes ? ` · ${escapeHtml(plan.notes)}` : ''}</small></span><span class="plan-kind">${escapeHtml(prettySport(plan.type || ''))}</span></div>`).join('') : '<div class="plan-empty">Importiere deinen Trainingsplan, um ihn hier zu sehen.</div>';
  document.querySelectorAll('[data-complete-plan]').forEach((checkbox) => checkbox.addEventListener('change', () => {
    if (checkbox.checked) completePlan(checkbox.dataset.completePlan);
  }));
}

function clearTrainingPlan() {
  if (!store.plans.length) return showToast('Es gibt keine geplanten Einheiten zum Löschen.');
  const confirmed = window.confirm('Alle noch geplanten Einheiten entfernen? Absolvierte Trainings bleiben erhalten.');
  if (!confirmed) return;
  store.plans = [];
  persist();
  renderPlan();
  renderDashboard();
  window.dispatchEvent(new Event('a-training:workouts-updated'));
  showToast('Trainingsplan geleert. Absolvierte Trainings bleiben erhalten.');
}

function exportCompletedActivities() {
  if (!store.activities.length) return showToast('Noch keine absolvierten Trainings zum Exportieren.');
  let logs = [];
  try {
    logs = JSON.parse(localStorage.getItem('a-training-hub.v1') || '{}').logs || [];
  } catch {
    logs = [];
  }
  const logsByActivity = new Map(logs.map((log) => [log.activityId, log]));
  const headers = [
    'date', 'title', 'type', 'source', 'category', 'duration_minutes', 'distance_meters', 'distance_unit',
    'average_power_watts', 'average_heart_rate_bpm', 'zone1_minutes', 'zone2_minutes', 'zone3_minutes',
    'zone4_minutes', 'zone5_minutes', 'rpe_1_10', 'sleep_quality_1_5', 'toe_feedback_0_10',
    'leg_freshness_0_10', 'intensity', 'fueling_notes', 'maintenance_notes', 'description', 'intervals',
    'exercises_json', 'segments_json',
  ];
  const csvCell = (value) => `"${String(value ?? '').replace(/"/g, '""')}"`;
  const rows = [...store.activities]
    .sort((left, right) => String(left.date || '').localeCompare(String(right.date || '')))
    .map((activity) => {
      const log = logsByActivity.get(activity.id) || {};
      const zones = Array.isArray(activity.zoneMinutes) ? activity.zoneMinutes : [];
      return [
        String(activity.date || '').slice(0, 10), activity.title, activity.type, activity.source,
        activity.category || (activity.source === 'plan' ? 'training' : ''), activity.duration,
        activity.distanceMeters, activity.distanceUnit, log.power ?? activity.averagePower,
        log.heartRate ?? activity.averageHeartRate, ...Array.from({ length: 5 }, (_, index) => zones[index] ?? ''),
        log.rpe, log.sleep, log.toeFeedback, log.legFreshness, log.intensity || activity.intensity,
        log.fueling, log.maintenance, activity.description, activity.intervals,
        activity.exercises ? JSON.stringify(activity.exercises) : '',
        activity.segments ? JSON.stringify(activity.segments) : '',
      ].map(csvCell).join(',');
    });
  const csv = `\uFEFF${[headers.map(csvCell).join(','), ...rows].join('\r\n')}`;
  const downloadUrl = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = downloadUrl;
  link.download = `a-training-absolvierte-trainings-${new Date().toISOString().slice(0, 10)}.csv`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(downloadUrl), 1000);
  showToast(`${rows.length} absolvierte Trainings als CSV exportiert.`);
}

function completePlan(planId) {
  const planIndex = store.plans.findIndex((plan) => plan.id === planId);
  if (planIndex < 0) return;
  const [plan] = store.plans.splice(planIndex, 1);
  store.activities.unshift({
    id: plan.id,
    source: 'plan',
    title: plan.title || prettySport(plan.type),
    type: plan.type || 'Training',
    date: plan.date || new Date().toISOString().slice(0, 10),
    duration: Number(plan.duration) || 0,
    distanceMeters: Number(plan.distanceMeters) || 0,
    distanceUnit: plan.distanceUnit || 'km',
    averagePower: Number(plan.averagePower) || null,
    zoneMinutes: Array.isArray(plan.zoneMinutes) ? plan.zoneMinutes : null,
    averageHeartRate: Number(plan.averageHeartRate) || null,
    segments: Array.isArray(plan.segments) ? plan.segments : null,
    intensity: plan.intensity || '',
    category: plan.category || 'training',
    description: plan.description || '',
    intervals: plan.intervals || '',
    notes: plan.notes || '',
  });
  persist();
  renderPlan();
  renderDashboard();
  showToast('Einheit als absolviert gespeichert.');
}

function parseCsv(text) {
  const source = text.replace(/^\uFEFF/, '');
  const firstLine = source.split(/\r?\n/, 1)[0];
  const delimiter = firstLine.includes(';') ? ';' : ',';
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  for (let index = 0; index < source.length; index += 1) {
    const character = source[index];
    if (character === '"') {
      if (quoted && source[index + 1] === '"') { cell += '"'; index += 1; }
      else quoted = !quoted;
    } else if (character === delimiter && !quoted) {
      row.push(cell.trim()); cell = '';
    } else if ((character === '\n' || character === '\r') && !quoted) {
      if (character === '\r' && source[index + 1] === '\n') index += 1;
      row.push(cell.trim());
      if (row.some((value) => value !== '')) rows.push(row);
      row = []; cell = '';
    } else {
      cell += character;
    }
  }
  row.push(cell.trim());
  if (row.some((value) => value !== '')) rows.push(row);
  if (rows.length < 2) throw new Error('Die CSV-Datei braucht eine Kopfzeile und mindestens eine Einheit.');
  const headers = rows[0].map((header) => header.toLowerCase().replace(/\s+/g, '_'));
  return rows.slice(1).map((cells) => {
    return Object.fromEntries(headers.map((header, index) => [header, cells[index] || '']));
  });
}

function normalizePlanRows(input) {
  const rows = Array.isArray(input) ? input : input.workouts || input.sessions || input.plan;
  if (!Array.isArray(rows)) throw new Error('JSON muss eine Liste oder ein Objekt mit workouts, sessions oder plan enthalten.');
  return rows.map((row) => {
    const lower = Object.fromEntries(Object.entries(row).map(([key, value]) => [key.toLowerCase(), value]));
    const date = String(lower.date || lower.datum || '').trim();
    const title = String(lower.title || lower.name || lower.workout || lower.einheit || '').trim();
    const type = String(lower.type || lower.sport || lower.sportart || 'Training').trim();
    const numberValue = (value) => Number(String(value ?? '').replace(',', '.')) || 0;
    const duration = numberValue(lower.duration || lower.dauer);
    const zoneMinutes = [1, 2, 3, 4, 5].map((zone) => Number(String(lower[`zone${zone}`] ?? lower[`zone_${zone}`] ?? lower[`z${zone}`] ?? '').replace(',', '.')) || 0);
    if (!date && !title) return null;
    const distanceUnit = String(lower.distanceunit || lower.distance_unit || lower.distanz_einheit || 'km').toLowerCase();
    const distance = numberValue(lower.distance || lower.distanz);
    const distanceMeters = distance * (distanceUnit === 'm' ? 1 : 1000);
    const intensity = String(lower.intensity || lower.intensitaet || lower.intensität || '').trim().toLowerCase();
    const rawCategory = String(lower.category || lower.kategorie || '').trim().toLowerCase();
    return {
      id: crypto.randomUUID(), date, title: title || prettySport(type), type, duration,
      intensity, category: ['competition', 'wettkampf', 'race'].includes(rawCategory) ? 'competition' : 'training',
      distanceMeters, distanceUnit: distanceUnit === 'm' ? 'm' : 'km',
      averagePower: numberValue(lower.averagepower || lower.average_watts || lower.power || lower.watt) || null,
      averageHeartRate: numberValue(lower.averageheartrate || lower.average_heartrate || lower.heart_rate || lower.puls) || null,
      intervals: String(lower.intervals || lower.intervalle || ''),
      description: String(lower.description || lower.beschreibung || ''),
      notes: String(lower.notes || lower.notizen || ''),
      zoneMinutes: zoneMinutes.some(Boolean) ? zoneMinutes : null,
    };
  }).filter(Boolean);
}

async function importPlan(file) {
  if (!file) return;
  if (file.size > 10 * 1024 * 1024) return showToast('Die Datei darf maximal 10 MB groß sein.', true);
  try {
    const text = await file.text();
    const parsed = file.name.toLowerCase().endsWith('.json') ? JSON.parse(text) : parseCsv(text);
    const imported = normalizePlanRows(parsed);
    if (!imported.length) throw new Error('Keine gültigen Einheiten gefunden. Prüfe Datum und Titel.');
    store.plans = [...store.plans, ...imported];
    persist(); renderPlan(); renderDashboard();
    window.dispatchEvent(new Event('a-training:workouts-updated'));
    document.querySelector('#file-name').textContent = `${file.name} · ${imported.length} Einheiten importiert`;
    showToast(`${imported.length} geplante Einheiten importiert.`);
  } catch (error) {
    showToast(`Import fehlgeschlagen: ${error.message}`, true);
  }
}

function downloadTemplate() {
  const content = [
    'date,title,type,category,duration,intensity,zone1,zone2,zone3,zone4,zone5,distance,distanceUnit,averagePower,averageHeartRate,intervals,description,notes',
    '2027-01-04,Grundlagenlauf,Run,training,50,easy,10,30,8,2,0,8,km,,142,,Locker im Zone-2-Bereich,Schuhdruck beobachten',
    '2027-01-05,Technikschwimmen,Swim,training,45,technique,20,15,5,0,0,1500,m,,125,8 x 50 m,"Technik, ruhige Wenden und saubere Lage",Pullbuoy optional',
    '2027-01-06,Radtest,Ride,training,60,key,5,10,15,20,10,30,km,198,150,20-Minuten-Test,Test gleichmäßig fahren,Indoortrainer',
    '2027-01-07,Löwen-Triathlon,Triathlon,competition,90,hard,10,20,20,20,10,42,km,190,158,Swim + Bike + Run,Wechsel zügig aber kontrolliert,Wettkampf',
  ].join('\n');
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([content], { type: 'text/csv;charset=utf-8' }));
  link.download = 'a-training-trainingsplan.csv';
  link.click();
  URL.revokeObjectURL(link.href);
}

async function syncStrava() {
  const button = document.querySelector('#refresh-button');
  button.classList.add('is-loading');
  try {
    const response = await fetch('/api/activities');
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'Synchronisierung nicht möglich.');
    const localActivities = store.activities.filter((item) => item.source !== 'strava');
    store.activities = [...data.activities, ...localActivities];
    persist(); renderDashboard();
    document.querySelector('#sync-label').textContent = `STRAVA · ${formatDate(data.syncedAt, { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}`;
    showToast(`${data.activities.length} Strava-Aktivitäten geladen.`);
  } catch {
    showToast(`Synchronisierung fehlgeschlagen. ${store.activities.length} lokal gespeicherte Einheiten bleiben verfügbar.`, true);
  } finally {
    button.classList.remove('is-loading');
  }
}

async function initialize() {
  window.addEventListener('a-training:workouts-updated', () => {
    store = readStore();
    renderPlan(); renderDashboard(); renderStrength();
  });
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  }
  document.querySelector('#today-label').textContent = new Intl.DateTimeFormat('de-DE', { weekday: 'long', day: '2-digit', month: 'long' }).format(new Date());
  document.querySelector('#session-date').value = new Date().toISOString().slice(0, 10);
  document.querySelector('#endurance-date').value = new Date().toISOString().slice(0, 10);
  updateEnduranceMode();
  if (store.activeWorkout) {
    document.querySelector('#session-name').value = store.activeWorkout.title || 'Krafttraining';
    document.querySelector('#session-date').value = store.activeWorkout.date || new Date().toISOString().slice(0, 10);
    exercises = (store.activeWorkout.exercises || []).map((exercise) => ({ ...exercise, id: crypto.randomUUID() }));
  } else {
    const draft = JSON.parse(localStorage.getItem(`${STORE_KEY}.draft`) || 'null');
    if (draft) {
    document.querySelector('#session-name').value = draft.name || 'Krafttraining';
    document.querySelector('#session-date').value = draft.date || new Date().toISOString().slice(0, 10);
    document.querySelector('#session-duration').value = draft.duration || 60;
    exercises = (draft.exercises || []).map((exercise) => ({ ...exercise, id: crypto.randomUUID() }));
    }
  }
  renderExerciseEditor(); renderDashboard(); renderStrength(); renderPlan();
  renderWorkoutControls();
  if (store.activeWorkout) {
    renderWorkoutTimer();
    workoutTimerInterval = setInterval(renderWorkoutTimer, 1000);
  }

  document.querySelectorAll('[data-view]').forEach((button) => button.addEventListener('click', () => setView(button.dataset.view)));
  const trainingDialog = document.querySelector('#training-kind-dialog');
  document.querySelector('#start-training').addEventListener('click', () => trainingDialog.showModal());
  document.querySelector('#close-training-dialog').addEventListener('click', () => trainingDialog.close());
  trainingDialog.querySelectorAll('[data-workout-kind]').forEach((button) => button.addEventListener('click', () => {
    trainingDialog.close();
    setView(button.dataset.workoutKind);
  }));
  trainingDialog.addEventListener('click', (event) => {
    if (event.target === trainingDialog) trainingDialog.close();
  });
  document.querySelector('#endurance-form').addEventListener('submit', finishEnduranceWorkout);
  document.querySelector('#endurance-type').addEventListener('change', () => {
    const type = document.querySelector('#endurance-type').value;
    const title = document.querySelector('#endurance-name');
    if (title.value === 'Ausdauertraining' || title.value === 'Triathlon') title.value = type === 'Triathlon' ? 'Triathlon' : 'Ausdauertraining';
    document.querySelector('#endurance-distance-unit').value = type === 'Swim' ? 'm' : 'km';
    updateEnduranceMode();
  });
  document.querySelector('#endurance-form').addEventListener('input', updateEndurancePreview);
  document.querySelector('#endurance-form').addEventListener('change', updateEndurancePreview);
  document.querySelector('#cancel-endurance').addEventListener('click', () => setView('dashboard'));
  document.querySelector('#cancel-endurance-form').addEventListener('click', () => setView('dashboard'));
  document.querySelector('#add-exercise').addEventListener('click', () => { exercises.push(newExercise()); saveDraft(); renderExerciseEditor(); });
  document.querySelector('#save-template').addEventListener('click', saveWorkoutTemplate);
  document.querySelector('#start-workout').addEventListener('click', () => startWorkout());
  document.querySelector('#save-workout').addEventListener('click', finishWorkout);
  ['#session-name', '#session-date', '#session-duration'].forEach((selector) => document.querySelector(selector).addEventListener('input', saveDraft));
  document.querySelector('#plan-file').addEventListener('change', (event) => importPlan(event.target.files[0]));
  document.querySelector('#download-template').addEventListener('click', downloadTemplate);
  document.querySelector('#clear-plan').addEventListener('click', clearTrainingPlan);
  document.querySelector('#export-activities-csv').addEventListener('click', exportCompletedActivities);
  document.querySelector('#refresh-button').addEventListener('click', syncStrava);
  document.querySelector('#upcoming-plan-link').addEventListener('click', () => setView('plan'));

  const params = new URLSearchParams(location.search);
  if (params.get('strava') === 'connected') showToast('Strava verbunden. Aktivitäten werden geladen.');
  if (params.get('strava') === 'missing-config') showToast('Hinterlege zuerst deine Strava-Zugangsdaten in der .env.', true);
  if (params.get('strava') === 'denied') showToast('Strava-Verbindung wurde abgebrochen.', true);
  if (params.has('strava')) history.replaceState(null, '', location.pathname + location.hash);

  try {
    const response = await fetch('/api/status');
    status = await response.json();
  } catch {
    status = { connected: false, configured: false };
  }
  const connectLink = document.querySelector('#connect-strava');
  document.querySelector('#connection-copy').textContent = status.connected
    ? 'Verbindung aktiv · Aktivitäten auf Abruf laden'
    : status.configured
      ? 'Verbinde dein Konto für automatische Importe'
      : 'Für eine API-App ist ein aktives Strava-Abo nötig.';
  connectLink.href = status.configured ? '/auth/strava' : 'https://www.strava.com/settings/api';
  connectLink.target = status.configured ? '_self' : '_blank';
  connectLink.rel = 'noopener noreferrer';
  connectLink.innerHTML = status.connected
    ? 'Verbunden <span aria-hidden="true">✓</span>'
    : status.configured
      ? 'Verbinden <span aria-hidden="true">↗</span>'
      : 'API einrichten <span aria-hidden="true">↗</span>';
  if (status.connected) {
    document.querySelector('#sync-label').textContent = 'STRAVA VERBUNDEN';
    await syncStrava();
  } else if (status.configured) {
    document.querySelector('#sync-label').textContent = 'STRAVA BEREIT';
  }
  const initialView = location.hash.slice(1);
  if (['dashboard', 'strength', 'plan'].includes(initialView)) setView(initialView);
}

initialize();