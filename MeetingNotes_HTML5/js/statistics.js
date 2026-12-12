/* Statisztika modul */
(() => {
  'use strict';

  const DAY_MS = 24 * 60 * 60 * 1000;

  // Állapot feliratok
  const STATUS = {
    completed: 'Elkészült',
    running: 'Feldolgozás alatt',
    queued: 'Várakozik',
    failed: 'Sikertelen',
    cancelled: 'Megszakítva',
    unknown: 'Nem elérhető'
  };

  // Állapot kódok
  const STATUS_ALIASES = {
    done: 'completed',
    completed_with_errors: 'failed',
    processing: 'running',
    waiting: 'queued',
    pending: 'queued',
    error: 'failed',
    canceled: 'cancelled'
  };

  // Időbontások
  const GROUPINGS = ['day', 'week', 'month'];
  const numberFormat = new Intl.NumberFormat('hu-HU');
  const dayFormat = new Intl.DateTimeFormat('hu-HU', { month: 'short', day: 'numeric' });
  const monthFormat = new Intl.DateTimeFormat('hu-HU', { year: 'numeric', month: 'short' });

  // A date input helyi napot jelent, nem UTC-dátumot
  function parseDate(value) {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;

    const [year, month, day] = value.split('-').map(Number);
    const date = new Date(year, month - 1, day);
    return date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day
      ? date
      : null;
  }

  // A dátumot a HTML dátummező által várt formára alakítja
  function dateInputValue(date) {
    const pad = number => String(number).padStart(2, '0');
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  }

  // Nap hozzáadás
  function addDays(date, days) {
    return new Date(date.getFullYear(), date.getMonth(), date.getDate() + days);
  }

  // Választott időszak ellenőrzés, adat összeállítás
  function dateRange(from, to) {
    const start = parseDate(from);
    const end = parseDate(to);
    if (!start || !end) throw new Error('Adj meg érvényes kezdő- és záródátumot.');

    // UTC-napokkal számolunk, így az óraátállítás nem változtatja meg a napok számát
    const days = (Date.UTC(end.getFullYear(), end.getMonth(), end.getDate()) -
      Date.UTC(start.getFullYear(), start.getMonth(), start.getDate())) / DAY_MS + 1;
    if (days < 1) throw new Error('A záródátum nem lehet korábbi a kezdésnél.');
    if (days > 365) throw new Error('Legfeljebb 365 napos időszak választható.');

    // A felső határ a következő nap eleje, így a zárónap is teljes egészében beleszámít
    const endExclusive = addDays(end, 1);
    return {
      start,
      endExclusive,
      inclusiveDays: days,
      fromUtc: start.toISOString(),
      toUtc: endExclusive.toISOString()
    };
  }

  // API állapot-diagram kategória normalizálás
  function normalizeStatus(value) {
    const status = String(value ?? '').toLowerCase();
    return STATUS_ALIASES[status] || (Object.hasOwn(STATUS, status) ? status : 'unknown');
  }

  // Hét, vagy hónap kezdet keresése
  function bucketStart(date, grouping) {
    if (grouping === 'month') return new Date(date.getFullYear(), date.getMonth(), 1);
    if (grouping === 'week') {
      const daysSinceMonday = (date.getDay() + 6) % 7;
      return addDays(date, -daysSinceMonday);
    }
    return new Date(date.getFullYear(), date.getMonth(), date.getDate());
  }

  // Következő statisztikai időszak első napja
  function nextBucket(date, grouping) {
    return grouping === 'month'
      ? new Date(date.getFullYear(), date.getMonth() + 1, 1)
      : addDays(date, grouping === 'week' ? 7 : 1);
  }

  // Megbeszélések állapot-időszak összesítés
  function aggregate(records, from, to, grouping = 'day') {
    if (!Array.isArray(records)) throw new Error('Az API válasza nem tartalmaz megbeszéléslistát.');
    if (!GROUPINGS.includes(grouping)) throw new Error('Ismeretlen időbontás.');

    const { start, endExclusive } = dateRange(from, to);
    // Minden állapothoz külön számláló
    const counts = Object.fromEntries(Object.keys(STATUS).map(key => [key, 0]));
    const buckets = [];
    const bucketsByDate = new Map();

    for (let day = bucketStart(start, grouping); day < endExclusive; day = nextBucket(day, grouping)) {
      const bucket = {
        key: dateInputValue(day),
        label: (grouping === 'month' ? monthFormat : dayFormat).format(day),
        count: 0
      };
      buckets.push(bucket);
      bucketsByDate.set(bucket.key, bucket);
    }

    let total = 0;
    for (const record of records) {
      if (!record?.createdAtUtc) continue;

      const created = new Date(record.createdAtUtc);
      if (!Number.isFinite(created.getTime()) || created < start || created >= endExclusive) continue;

      total++;
      counts[normalizeStatus(record.status)]++;
      const bucket = bucketsByDate.get(dateInputValue(bucketStart(created, grouping)));
      if (bucket) bucket.count++;
    }

    return {
      total,
      counts,
      inProgress: counts.running + counts.queued,
      completedRatio: total ? Math.round(counts.completed / total * 100) : 0,
      buckets,
      maxBucketCount: Math.max(0, ...buckets.map(bucket => bucket.count))
    };
  }

  // DOM-ban létrehozás
  function createElement(tag, className, text) {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (text !== undefined) element.textContent = String(text);
    return element;
  }

  // Oszlopdiagram felépítése
  function renderTrend(container, data) {
    container.replaceChildren();
    if (!data.total) {
      container.append(createElement('p', 'sm-empty', 'Nincs megjeleníthető megbeszélés.'));
      return;
    }

    for (const bucket of data.buckets) {
      const column = createElement('div', 'sm-trend-item');
      const track = createElement('div', 'sm-trend-track');
      const bar = createElement('div', 'sm-trend-bar');
      bar.style.height = `${data.maxBucketCount ? bucket.count / data.maxBucketCount * 100 : 0}%`;
      track.append(bar);
      column.append(
        createElement('span', 'sm-trend-value', bucket.count || ''),
        track,
        createElement('span', 'sm-trend-label', bucket.label)
      );
      column.title = `${bucket.label}: ${bucket.count} megbeszélés`;
      column.setAttribute('aria-label', column.title);
      container.append(column);
    }
  }

  // Darabszámát és százalékos diagram felépítése
  function renderStatuses(list, bar, data) {
    list.replaceChildren();
    bar.replaceChildren();

    for (const [status, label] of Object.entries(STATUS)) {
      const count = data.counts[status];
      const percent = data.total ? count / data.total * 100 : 0;
      const row = createElement('div', 'sm-status-row');
      const name = createElement('span', 'sm-status-name');
      name.append(createElement('i', `sm-status-dot sm-${status}`), document.createTextNode(label));
      row.append(name, createElement('strong', '', numberFormat.format(count)),
        createElement('small', '', `${Math.round(percent)}%`));
      list.append(row);

      if (count > 0) {
        const segment = createElement('div', `sm-status-segment sm-${status}`);
        segment.style.width = `${percent}%`;
        segment.title = `${label}: ${count}`;
        bar.append(segment);
      }
    }
  }

  // Dashboard létrehozása
  function createDashboard({ root, fetchStatistics, isAuthenticated }) {
    if (!root) throw new Error('A statisztika nézet nem található.');

    const get = id => root.querySelector(`#${id}`);
    const fromInput = get('statisticsFrom');
    const toInput = get('statisticsTo');
    const groupingInput = get('statisticsGrouping');
    const refreshButton = get('statisticsRefresh');
    const feedback = get('statisticsFeedback');
    const emptyMessage = get('statisticsEmpty');
    const trend = get('statisticsTrend');
    const statusList = get('statisticsStatuses');
    const statusBar = get('statisticsStatusBar');

    const metrics = {
      total: get('statisticsTotal'),
      completed: get('statisticsCompleted'),
      progress: get('statisticsProgress'),
      rate: get('statisticsRate')
    };
    const presets = [...root.querySelectorAll('[data-statistics-range]')];

    let requestNumber = 0;
    let activeRequest = null;

    // Betöltés-hiba állaptüzenet
    function setFeedback(message, error = false) {
      feedback.textContent = message;
      feedback.classList.toggle('is-error', error);
    }

    // Statisztika pucolása
    function clearResults() {
      Object.values(metrics).forEach(element => { element.textContent = '—'; });
      trend.replaceChildren();
      statusList.replaceChildren();
      statusBar.replaceChildren();
      emptyMessage.hidden = true;
    }

    // Adatok frissítése, megjelenítése
    function displayResults(data, unavailableStatuses) {
      metrics.total.textContent = numberFormat.format(data.total);
      metrics.completed.textContent = numberFormat.format(data.counts.completed);
      metrics.progress.textContent = numberFormat.format(data.inProgress);
      metrics.rate.textContent = `${data.completedRatio}%`;
      emptyMessage.hidden = data.total > 0;

      renderTrend(trend, data);
      trend.parentElement.scrollLeft = trend.parentElement.scrollWidth;
      renderStatuses(statusList, statusBar, data);
    }

    // Lekérdezés megszakítása
    function cancelRequest() {
      requestNumber++;
      activeRequest?.abort();
      activeRequest = null;
      refreshButton.disabled = false;
    }

    // Dátumtartomány statisztika lekérdezése, megjelenítése
    async function refresh() {
      cancelRequest();

      if (!isAuthenticated()) {
        clearResults();
        setFeedback('A statisztikák megtekintéséhez jelentkezz be.');
        return;
      }

      let range;
      try {
        range = dateRange(fromInput.value, toInput.value);
      } catch (error) {
        clearResults();
        setFeedback(error.message, true);
        return;
      }

      // Feldolgozás ellenőrzés
      const currentRequest = requestNumber;
      const controller = new AbortController();
      activeRequest = controller;
      refreshButton.disabled = true;
      setFeedback('Statisztikai adatok betöltése…');

      try {
        const response = await fetchStatistics(range.fromUtc, range.toUtc, controller.signal);
        if (currentRequest !== requestNumber || !isAuthenticated()) return;

        const data = aggregate(response?.records, fromInput.value, toInput.value, groupingInput.value);
        displayResults(data, response.unavailableStatuses || 0);
        setFeedback(`${numberFormat.format(data.total)} megbeszélés adatai betöltve.`);
      } catch (error) {
        if (currentRequest !== requestNumber || error.name === 'AbortError') return;
        clearResults();
        setFeedback(`A statisztika nem érhető el: ${error.message || 'Ismeretlen hiba'}`, true);
      } finally {
        if (currentRequest === requestNumber) {
          activeRequest = null;
          refreshButton.disabled = false;
        }
      }
    }

    // Időszak választás, adatok frissítése
    function selectPreset(days) {
      const today = new Date();
      fromInput.value = dateInputValue(addDays(today, 1 - days));
      toInput.value = dateInputValue(today);
      presets.forEach(button => {
        button.classList.toggle('is-selected', Number(button.dataset.statisticsRange) === days);
      });
      refresh();
    }

    // Gyorsszűrő kikapcsolása
    function selectCustomRange() {
      presets.forEach(button => button.classList.remove('is-selected'));
      refresh();
    }

    const today = new Date();
    fromInput.value = dateInputValue(addDays(today, -29));
    toInput.value = dateInputValue(today);

    refreshButton.addEventListener('click', refresh);
    fromInput.addEventListener('change', selectCustomRange);
    toInput.addEventListener('change', selectCustomRange);
    groupingInput.addEventListener('change', refresh);
    presets.forEach(button => {
      button.addEventListener('click', () => selectPreset(Number(button.dataset.statisticsRange)));
    });

    return {
      refresh,
      hide: cancelRequest,
      // Kijelentkezéskor adatok pucolása
      reset() {
        cancelRequest();
        clearResults();
        setFeedback('A statisztikák megtekintéséhez jelentkezz be.');
      }
    };
  }

  const statistics = { createDashboard, aggregate, dateRange, normalizeStatus, dateInputValue };
  if (typeof window !== 'undefined') window.MeetingStatistics = statistics;
  if (typeof module !== 'undefined' && module.exports) module.exports = statistics;
})();
