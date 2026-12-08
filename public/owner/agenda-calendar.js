'use strict';

const agendaWorkReasons = {
  day_off: 'İzinli',
  off_shift: 'Vardiya dışı',
  branch_closed: 'Şube kapalı',
  time_off: 'Çalışma dışı'
};

globalThis.agendaStartOfDay = function agendaStartOfDay(date, zone) {
  const minute = 60_000;
  const localDate = new Intl.DateTimeFormat('sv-SE', {
    timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit'
  });
  const utcMinute = Date.parse(date + 'T00:00:00Z') / minute;
  // Find the first local minute of the date, including zones that skip midnight.
  let first = utcMinute - 1440;
  let last = utcMinute + 1440;
  while (first < last) {
    const middle = Math.floor((first + last) / 2);
    if (localDate.format(middle * minute) < date) first = middle + 1;
    else last = middle;
  }
  return first * minute;
};

globalThis.renderAgendaCalendar = function renderAgendaCalendar(target, {
  days, zone = 'Europe/Istanbul', appointments = [], slots = [], staffColumns = [], slotGroups = [],
  staffBlocks = [], overview, onSlot, onBooking, onMove, getMoveSlots, today, selectedDate, scrollToSelectedDate = true
}) {
  const minute = 60_000;
  const pixelsPerMinute = 1;
  const minimumCardHeight = 24;
  const readableSlotHeight = 13;
  const clock = new Intl.DateTimeFormat('tr-TR', {
    timeZone: zone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
  });
  const clockWithOffset = new Intl.DateTimeFormat('tr-TR', {
    timeZone: zone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZoneName: 'shortOffset'
  });
  const localDate = new Intl.DateTimeFormat('sv-SE', {
    timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit'
  });
  const weekday = new Intl.DateTimeFormat('tr-TR', {timeZone: 'UTC', weekday: 'long'});
  const shortDate = new Intl.DateTimeFormat('tr-TR', {timeZone: 'UTC', day: 'numeric', month: 'short'});
  const fullDate = new Intl.DateTimeFormat('tr-TR', {timeZone: 'UTC', dateStyle: 'full'});
  const statuses = {
    pending: 'Bekliyor', confirmed: 'Onaylı', completed: 'Tamamlandı', cancelled: 'İptal edildi', no_show: 'Gelmedi'
  };
  const branches = new Map(overview?.branches?.map(branch => [String(branch.id), branch]));
  const movable = new Map();
  const timelines = new Map();
  const isWeek = days.length > 1;
  const hasStaff = staffColumns.length > 0;
  const todayKey = today || localDate.format(new Date());

  function element(tag, className, content) {
    const node = document.createElement(tag);
    node.className = className;
    if (content !== undefined) node.textContent = content;
    return node;
  }

  const dayStarts = new Map();
  function startOfDay(date) {
    if (!dayStarts.has(date)) dayStarts.set(date, agendaStartOfDay(date, zone));
    return dayStarts.get(date);
  }

  function interval(row) {
    return {row, start: Date.parse(row.startsAt), end: Date.parse(row.endsAt)};
  }

  function segment(entry, dayStart, dayEnd) {
    return {
      ...entry,
      from: (Math.max(entry.start, dayStart) - dayStart) / minute,
      to: (Math.min(entry.end, dayEnd) - dayStart) / minute
    };
  }

  const bookingIntervals = appointments.map(interval).filter(entry => entry.end > entry.start);
  const slotIntervals = slots.map(interval).filter(entry => entry.end > entry.start);
  const slotsByStaff = new Map(slotGroups.map(group => [
    String(group.staffId), group.slots.map(interval).filter(entry => entry.end > entry.start)
  ]));
  const blocksByStaff = new Map(staffBlocks.map(group => [
    String(group.staffId), group.blocks.map(interval).filter(entry =>
      entry.end > entry.start && Object.hasOwn(agendaWorkReasons, entry.row.reason))
  ]));
  const calendarDays = days.map(date => {
    const dateValue = Date.parse(date + 'T00:00:00Z');
    const nextDate = new Date(dateValue + 1440 * minute).toISOString().slice(0, 10);
    const start = startOfDay(date);
    const end = startOfDay(nextDate);
    const length = (end - start) / minute;
    const bookings = bookingIntervals.filter(entry => entry.start < end && entry.end > start);
    const columns = (hasStaff ? staffColumns : [null]).map(staff => ({
      staff,
      bookings: bookings.filter(({row}) => {
        if (!staff) return true;
        const assigned = row.staff || [];
        return staff.id ? assigned.some(person => String(person.id) === staff.id) : !assigned.length;
      }).map(entry => segment(entry, start, end)),
      slots: (staff ? slotsByStaff.get(staff.id) || [] : slotIntervals)
        .filter(entry => entry.start >= start && entry.start < end)
        .map(entry => segment(entry, start, end)).sort((a, b) => a.from - b.from),
      blocks: (blocksByStaff.get(staff?.id) || [])
        .filter(entry => entry.start < end && entry.end > start)
        .map(entry => segment(entry, start, end)).sort((a, b) => a.from - b.from)
    }));
    return {
      date, dateValue, start, length, columns, clockChanges: length !== 1440 || clock.format(start) !== '00:00'
    };
  });
  let firstHour = 8;
  let lastHour = 20;
  let hasEntries = false;
  for (const day of calendarDays) {
    for (const {bookings, slots} of day.columns) {
      for (const entry of [...bookings, ...slots]) {
        hasEntries = true;
        firstHour = Math.min(firstHour, Math.floor(entry.from / 60));
        lastHour = Math.max(lastHour, Math.ceil(entry.to / 60));
      }
    }
  }
  const gridStart = firstHour * 60;
  const gridEnd = lastHour * 60;
  const hours = Array.from({length: lastHour - firstHour + 1}, (_, index) => firstHour + index);

  function position(node, from, height) {
    node.style.setProperty('--agenda-top', (from - gridStart) * pixelsPerMinute + 'px');
    if (height !== undefined) node.style.setProperty('--agenda-height', height + 'px');
  }

  function bookingLanes(entries, daySlots) {
    const ordered = entries.sort((a, b) => a.from - b.from || b.to - a.to);
    let lanes = [];
    let group = [];
    let groupEnd = -1;
    function sizeGroup() {
      if (!group.length) return;
      const first = group[0].from;
      const adjacentSlots = daySlots.filter(slot => slot.from < groupEnd && slot.displayEnd > first);
      for (const slot of adjacentSlots) slot.shareRail = true;
      for (const entry of group) {
        entry.lanes = lanes.length;
        entry.shareRail = adjacentSlots.length > 0;
      }
    }
    for (const entry of ordered) {
      if (entry.from >= groupEnd) {
        sizeGroup();
        lanes = [];
        group = [];
      }
      const minimumMinutes = (minimumCardHeight + 2) / pixelsPerMinute;
      const displayEnd = Math.max(entry.to, entry.from + minimumMinutes);
      const openLane = lanes.findIndex(end => end <= entry.from);
      entry.lane = openLane === -1 ? lanes.length : openLane;
      lanes[entry.lane] = displayEnd;
      groupEnd = Math.max(...lanes);
      group.push(entry);
    }
    sizeGroup();
    return ordered;
  }

  function bookingButton(entry, day, staff) {
    const {row} = entry;
    const timeFormat = day.clockChanges ? clockWithOffset : clock;
    const time = clock.format(entry.start) + '–' + clock.format(entry.end);
    const expandedTime = timeFormat.format(entry.start) + ' – ' + timeFormat.format(entry.end);
    const name = row.customerName || 'Müşteri';
    const knownStatus = Object.hasOwn(statuses, row.status);
    const height = Math.max(minimumCardHeight, (entry.to - entry.from) * pixelsPerMinute - 2);
    const button = element('button', 'agenda-calendar-entry agenda-calendar-booking');
    button.type = 'button';
    button.dataset.appointmentId = row.id;
    if (knownStatus) button.dataset.status = row.status;
    if (entry.shareRail) button.classList.add('agenda-calendar-shares-rail');
    if (height < 30) button.classList.add('agenda-calendar-compact');
    if (height >= 58) button.classList.add('agenda-calendar-tall');
    position(button, entry.from, height);
    button.style.setProperty('--agenda-lane-start', entry.lane / entry.lanes);
    button.style.setProperty('--agenda-lane-end', (entry.lanes - entry.lane - 1) / entry.lanes);
    const label = [fullDate.format(day.dateValue), expandedTime, name, row.serviceName,
      staff?.name || row.staff?.map(person => person.name).join(', '), branches.get(String(row.branchId))?.name,
      knownStatus ? statuses[row.status] : undefined].filter(Boolean).join(' · ');
    button.setAttribute('aria-label', label);
    button.title = label;
    button.append(element('strong', 'agenda-calendar-customer', name),
      element('span', 'agenda-calendar-booking-time', time));
    if (row.serviceName) button.append(element('span', 'agenda-calendar-service', row.serviceName));
    if (knownStatus) button.append(element('span', 'agenda-calendar-status', statuses[row.status]));
    if (onMove && Number(row.canManage) === 1) {
      const grip = element('span', 'agenda-calendar-grip', '⠿');
      grip.setAttribute('aria-hidden', 'true');
      button.classList.add('agenda-calendar-movable');
      button.append(grip);
      movable.set(button, {row, staffId:staff?.id});
    }
    button.addEventListener('click', () => onBooking?.(row, button));
    return button;
  }

  function slotDisplayHeight(entry, next) {
    const nextStart = next?.from ?? gridEnd;
    return Math.max(1, Math.min(26, (Math.min(entry.to, nextStart) - entry.from) * pixelsPerMinute - 2));
  }

  function slotButton(entry, day, staff) {
    const timeFormat = day.clockChanges ? clockWithOffset : clock;
    const label = [fullDate.format(day.dateValue), staff?.name, timeFormat.format(entry.start),
      'Müsait başlangıç (' + timeFormat.format(entry.end) + ' bitiş)'].filter(Boolean).join(' · ');
    const {height} = entry;
    const button = element('button', 'agenda-calendar-entry agenda-calendar-slot');
    button.type = 'button';
    button.dataset.startsAt = entry.row.startsAt;
    if (entry.shareRail) button.classList.add('agenda-calendar-shares-rail');
    if (height < 3) button.classList.add('agenda-calendar-hairline');
    button.setAttribute('aria-label', label);
    button.title = label;
    if (height >= readableSlotHeight) button.append(element('span', 'agenda-calendar-slot-time', clock.format(entry.start)));
    position(button, entry.from, height);
    button.addEventListener('click', () => onSlot?.(entry.row, button, staff?.id));
    return button;
  }

  function denseSlotPicker(denseColumns) {
    const field = element('label', 'field agenda-calendar-slot-picker');
    const select = element('select', '');
    const placeholder = element('option', '', 'Saat seçin');
    placeholder.value = '';
    select.append(placeholder);
    const rows = new Map();
    for (const {day, column} of denseColumns) {
      const {staff, slots} = column;
      const group = element('optgroup', '');
      group.label = [fullDate.format(day.dateValue), staff?.name].filter(Boolean).join(' · ');
      const timeFormat = day.clockChanges ? clockWithOffset : clock;
      for (const entry of slots) {
        const option = element('option', '', timeFormat.format(entry.start));
        option.value = staff ? staff.id + ':' + entry.row.startsAt : entry.row.startsAt;
        rows.set(option.value, {row:entry.row, staffId:staff?.id});
        group.append(option);
      }
      select.append(group);
    }
    select.addEventListener('change', () => {
      const selection = rows.get(select.value);
      select.value = '';
      if (selection) onSlot?.(selection.row, select, selection.staffId);
    });
    field.append(element('span', '', 'Müsait saat seç'), select);
    return field;
  }

  function hourMarks(column, day) {
    const marks = element('div', 'agenda-calendar-hour-marks');
    if (!column) marks.setAttribute('aria-hidden', 'true');
    for (const hour of hours) {
      const mark = element('span', 'agenda-calendar-hour-mark');
      position(mark, hour * 60);
      if (!column) {
        const hourLabel = String(hour % 24).padStart(2, '0') + ':00';
        mark.textContent = hourLabel;
      } else if (day.clockChanges && hour * 60 < day.length) {
        mark.append(element('span', 'agenda-calendar-clock-change', clock.format(day.start + hour * 60 * minute)));
      }
      marks.append(mark);
    }
    return marks;
  }

  function blockTimes(day, entry) {
    if (entry.from === 0 && entry.to === day.length) return 'Tüm gün';
    const format = day.clockChanges ? clockWithOffset : clock;
    const start = format.format(day.start + entry.from * minute);
    const end = entry.to === day.length ? '24:00' : format.format(day.start + entry.to * minute);
    return start + '–' + end;
  }

  function blockLabel(day, staff, entry) {
    return [fullDate.format(day.dateValue), staff.name, blockTimes(day, entry), agendaWorkReasons[entry.row.reason]].join(' · ');
  }

  function workBand(day, staff, entry) {
    const from = Math.max(gridStart, entry.from);
    const to = Math.min(gridEnd, entry.to);
    const height = (to - from) * pixelsPerMinute;
    const reason = entry.row.reason;
    const band = element('div', 'agenda-calendar-work-band');
    band.dataset.reason = reason;
    band.setAttribute('role', 'img');
    band.setAttribute('aria-label', blockLabel(day, staff, entry));
    band.title = band.getAttribute('aria-label');
    position(band, from, height);
    if (height >= 12) band.append(element('strong', 'agenda-calendar-work-reason', agendaWorkReasons[reason]));
    if (height >= 40) band.append(element('span', 'agenda-calendar-work-time', blockTimes(day, entry)));
    return band;
  }

  function workDetails() {
    const list = element('ul', 'agenda-calendar-work-list');
    for (const day of calendarDays) {
      for (const {staff, blocks} of day.columns) {
        for (const entry of blocks) list.append(element('li', '', blockLabel(day, staff, entry)));
      }
    }
    if (!list.childElementCount) return null;
    const details = element('details', 'agenda-calendar-work-details');
    const summary = element('summary', '', 'Çalışılmayan saatler');
    list.tabIndex = 0;
    details.append(summary, list);
    return details;
  }

  function renderTimeline(day, {staff, bookings, slots, blocks}) {
    const timeline = element('div', 'agenda-calendar-timeline');
    if (staff) timeline.dataset.staffId = staff.id;
    timelines.set(timeline, {day, staff, blocks});
    for (const entry of blocks) {
      if (entry.from < gridEnd && entry.to > gridStart) timeline.append(workBand(day, staff, entry));
    }
    timeline.append(hourMarks(true, day));
    if (day.clockChanges) timeline.classList.add('agenda-calendar-transition');
    if (!hasStaff && hasEntries && !bookings.length && !slots.length) {
      timeline.append(element('p', 'agenda-calendar-empty-day', 'Kayıt yok'));
    }
    const controls = [
      ...bookingLanes(bookings, slots).map(entry => ({from: entry.from, button: bookingButton(entry, day, staff)})),
      ...slots.map(entry => ({from: entry.from, button: slotButton(entry, day, staff)}))
    ];
    controls.sort((a, b) => a.from - b.from).forEach(control => timeline.append(control.button));
    return timeline;
  }

  const calendar = element('div', 'agenda-calendar');
  if (!hasEntries) {
    calendar.append(element('p', 'agenda-calendar-note', isWeek ? 'Bu hafta kayıt yok.' : 'Bu gün için kayıt yok.'));
  }
  const slotColumns = calendarDays.flatMap(day => day.columns
    .filter(column => column.slots.length).map(column => ({day, column})));
  if (slotColumns.length) {
    calendar.append(element('p', 'agenda-calendar-key', 'Müsait başlangıç'));
    for (const {column} of slotColumns) {
      column.slots.forEach((entry, index) => {
        entry.height = slotDisplayHeight(entry, column.slots[index + 1]);
        entry.displayEnd = entry.from + (entry.height + 2) / pixelsPerMinute;
      });
    }
    const denseColumns = slotColumns.filter(({column}) => column.slots.some(entry => entry.height < readableSlotHeight));
    if (denseColumns.length) calendar.append(denseSlotPicker(denseColumns));
  }
  const schedule = workDetails();
  if (schedule) calendar.append(schedule);
  if (isWeek || staffColumns.length > 1) {
    const scrollHint = isWeek && staffColumns.length > 1 ? 'Diğer günleri ve kuaförleri görmek için takvimi yana kaydırın.'
      : isWeek ? 'Diğer günler için takvimi yana kaydırın.' : 'Diğer kuaförler için takvimi yana kaydırın.';
    const hintClass = isWeek && staffColumns.length > 1 ? ' agenda-calendar-scroll-hint-visible' : '';
    calendar.append(element('p', 'agenda-calendar-scroll-hint' + hintClass, scrollHint));
  }
  if (calendarDays.some(day => day.clockChanges)) {
    calendar.append(element('p', 'agenda-calendar-note', 'Saat değişimi olan günlerde yerel saatler gün sütununda gösterilir.'));
  }
  const scroll = element('div', 'agenda-calendar-scroll');
  scroll.setAttribute('role', 'region');
  scroll.setAttribute('aria-label', isWeek ? 'Haftalık randevu takvimi' : 'Günlük randevu takvimi');
  if (isWeek || staffColumns.length > 1) scroll.tabIndex = 0;
  const grid = element('div', isWeek ? 'agenda-calendar-grid agenda-calendar-week' : 'agenda-calendar-grid');
  if (hasStaff) {
    grid.classList.add('agenda-calendar-with-staff');
    grid.style.setProperty('--agenda-staff-count', staffColumns.length);
  }
  grid.style.setProperty('--agenda-days', days.length);
  grid.style.setProperty('--agenda-grid-height', ((gridEnd - gridStart) * pixelsPerMinute + minimumCardHeight) + 'px');
  const axis = element('div', 'agenda-calendar-axis');
  axis.setAttribute('aria-hidden', 'true');
  axis.append(element('div', 'agenda-calendar-heading agenda-calendar-axis-heading', 'Saat'), hourMarks(false));
  grid.append(axis);

  let selectedGroup;
  for (const day of calendarDays) {
    const column = element('section', 'agenda-calendar-day');
    column.dataset.date = day.date;
    if (day.date === selectedDate) selectedGroup = column;
    column.setAttribute('aria-label', fullDate.format(day.dateValue));
    const heading = element('h3', 'agenda-calendar-heading');
    const date = element('time', 'agenda-calendar-date');
    date.dateTime = day.date;
    date.append(element('span', 'agenda-calendar-weekday', weekday.format(day.dateValue)),
      element('span', 'agenda-calendar-short-date', shortDate.format(day.dateValue)));
    heading.append(date);
    if (day.date === todayKey) {
      column.classList.add('agenda-calendar-today');
      date.setAttribute('aria-current', 'date');
      heading.append(element('span', 'agenda-calendar-today-label', 'Bugün'));
    }
    column.append(heading);
    if (hasStaff) {
      const staffColumns = element('div', 'agenda-calendar-staff-columns');
      for (const track of day.columns) {
        const staff = element('div', 'agenda-calendar-staff');
        const inactive = track.staff.id && track.staff.disabled;
        staff.setAttribute('role', 'group');
        staff.setAttribute('aria-label', track.staff.name + (inactive ? ', randevuya kapalı' : ''));
        const name = element('h4', 'agenda-calendar-staff-name');
        name.append(element('span', 'agenda-calendar-staff-label', track.staff.name));
        if (inactive) name.append(element('span', 'agenda-calendar-staff-inactive', 'Kapalı'));
        name.title = track.staff.name;
        staff.append(name, renderTimeline(day, track));
        staffColumns.append(staff);
      }
      column.append(staffColumns);
    } else {
      column.append(renderTimeline(day, day.columns[0]));
    }
    grid.append(column);
  }
  if (movable.size) {
    const dragHint = hasStaff ? 'Randevuyu yeni saate veya kuaförün sütununa sürükleyin. Randevuyu açıp Taşı’yı da kullanabilirsiniz.'
      : 'Saati değiştirmek için randevuyu sürükleyin. Tarih ve saat seçmek için randevuyu açıp Taşı’yı kullanın.';
    calendar.append(element('p', 'agenda-calendar-note', dragHint));
    installAgendaDrag(calendar, grid, scroll, movable, timelines, {
      branches, zone, gridStart, gridEnd, pixelsPerMinute, onMove, getMoveSlots
    });
  }
  scroll.append(grid);
  calendar.append(scroll);
  target.replaceChildren(calendar);
  if (hasStaff && isWeek && selectedGroup && scrollToSelectedDate) {
    requestAnimationFrame(() => {
      if (calendar.isConnected && calendar.getClientRects().length) {
        scroll.scrollLeft = selectedGroup.getBoundingClientRect().left - axis.getBoundingClientRect().right;
      }
    });
  }
};

function installAgendaDrag(calendar, grid, scroll, movable, timelines, {
  branches, zone, gridStart, gridEnd, pixelsPerMinute, onMove, getMoveSlots
}) {
  const minute = 60_000;
  const marker = document.createElement('span');
  marker.className = 'agenda-calendar-drop';
  marker.setAttribute('aria-hidden', 'true');
  const markerLabel = document.createElement('span');
  markerLabel.className = 'agenda-calendar-drop-label';
  marker.append(markerLabel);
  const preview = getMoveSlots && document.createElement('div');
  let previewMessage, previewKey;
  if (preview) {
    preview.className = 'agenda-calendar-move-status';
    preview.setAttribute('role', 'status');
    preview.hidden = true;
    previewMessage = document.createElement('span');
    previewKey = document.createElement('span');
    previewKey.className = 'agenda-calendar-move-key';
    for (const [state, label] of [['available', 'Uygun başlangıç'], ['busy', 'Dolu']]) {
      const key = document.createElement('span');
      key.dataset.moveState = state;
      key.textContent = label;
      previewKey.append(key);
    }
    preview.append(previewMessage, previewKey);
    calendar.append(preview);
  }
  let drag, destination, frame, suppressClick;

  function startsFor(day) {
    if (!drag.starts.has(day)) {
      const starts = [];
      for (let offset = gridStart; offset < Math.min(day.length, gridEnd); offset++) {
        const wall = drag.clock.format(day.start + offset * minute);
        const localMinutes = Number(wall.slice(0, 2)) * 60 + Number(wall.slice(3, 5));
        if (localMinutes % drag.step === 0) starts.push(offset);
      }
      drag.starts.set(day, starts);
    }
    return drag.starts.get(day);
  }

  function groupFor(staff) {
    const id = staff ? staff.id : drag.currentStaffId;
    return drag.groups?.get(id == null ? null : String(id));
  }

  function slotAt(clientX, clientY) {
    const timeline = document.elementFromPoint(clientX, clientY)?.closest('.agenda-calendar-timeline');
    const track = timelines.get(timeline);
    if (!track || (track.staff && (!track.staff.id || track.staff.disabled))) return null;
    const {day, staff} = track;
    const end = Math.min(day.length, gridEnd);
    const raw = gridStart + (clientY - timeline.getBoundingClientRect().top) / pixelsPerMinute;
    if (raw < gridStart || raw >= end) return null;
    const starts = startsFor(day);
    const offset = starts.reduce((closest, time) => Math.abs(time - raw) <= Math.abs(closest - raw) ? time : closest, Infinity);
    if (!Number.isFinite(offset)) return null;
    const reason = track.blocks.find(entry => offset >= entry.from && offset < entry.to)?.row.reason;
    const instant = day.start + offset * minute;
    const state = groupFor(staff)?.get(instant);
    return {timeline, staff, offset, instant, reason, state};
  }

  function paintMoveBands() {
    const bands = [];
    const labels = {available:'Uygun', busy:'Dolu'};
    for (const [timeline, {day, staff}] of timelines) {
      if (staff && (!staff.id || staff.disabled)) continue;
      const group = groupFor(staff);
      if (!group?.size) continue;
      const starts = startsFor(day);
      const ranges = [];
      for (let index = 0; index < starts.length; index++) {
        const start = starts[index];
        const state = group.get(day.start + start * minute)?.state;
        if (!state) continue;
        // The drop cursor snaps to the nearest start, so each color ends halfway to the next one.
        const from = index === 0 ? gridStart : (starts[index - 1] + start) / 2;
        const to = index === starts.length - 1 ? Math.min(day.length, gridEnd) : (start + starts[index + 1]) / 2;
        const prior = ranges.at(-1);
        if (prior?.state === state && prior.to === from) prior.to = to;
        else ranges.push({from, to, state});
      }
      const fragment = document.createDocumentFragment();
      for (const {from, to, state} of ranges) {
        const band = document.createElement('span');
        band.className = 'agenda-calendar-move-band';
        band.dataset.moveState = state;
        band.setAttribute('aria-hidden', 'true');
        band.style.setProperty('--agenda-top', (from - gridStart) * pixelsPerMinute + 'px');
        band.style.setProperty('--agenda-height', (to - from) * pixelsPerMinute + 'px');
        if ((to - from) * pixelsPerMinute >= 13) band.textContent = labels[state];
        fragment.append(band);
        bands.push(band);
      }
      timeline.insertBefore(fragment, timeline.querySelector('.agenda-calendar-entry'));
    }
    return bands;
  }

  async function startMovePreview(activeDrag) {
    const request = new AbortController();
    activeDrag.previewRequest = request;
    const describe = duration => [activeDrag.row.serviceName,
      duration > 0 ? duration + ' dk' : ''].filter(Boolean).join(' · ');
    const duration = (Date.parse(activeDrag.row.endsAt) - Date.parse(activeDrag.row.startsAt)) / minute;
    const info = describe(duration);
    calendar.dataset.movePreview = 'loading';
    previewMessage.textContent = [info, 'Taşıma saatleri hesaplanıyor…'].filter(Boolean).join(' · ');
    previewKey.hidden = true;
    preview.hidden = false;
    const isCurrent = () => drag === activeDrag && !request.signal.aborted && grid.isConnected;
    try {
      const result = await getMoveSlots(activeDrag.row, {signal:request.signal});
      if (!isCurrent()) return;
      activeDrag.duration = Number(result.durationMinutes) || duration;
      activeDrag.currentStaffId = result.currentStaffId;
      activeDrag.groups = new Map(result.slotGroups.map(group => {
        const starts = new Map(group.busyStarts.map(value => [Date.parse(value), {state:'busy'}]));
        for (const slot of group.slots) starts.set(Date.parse(slot.startsAt), {state:'available', endsAt:Date.parse(slot.endsAt)});
        return [group.staffId == null ? null : String(group.staffId), starts];
      }));
      activeDrag.bands = paintMoveBands();
      calendar.dataset.movePreview = 'ready';
      const hasAvailableStarts = activeDrag.bands.some(band => band.dataset.moveState === 'available');
      previewMessage.textContent = [describe(activeDrag.duration), hasAvailableStarts ? '' : 'Bu görünümde uygun başlangıç yok.']
        .filter(Boolean).join(' · ');
      previewKey.hidden = false;
    } catch (error) {
      if (!isCurrent()) return;
      calendar.dataset.movePreview = 'error';
      const message = error?.status >= 400 && error?.status < 500 ? error.message : 'Taşıma saatleri gösterilemedi.';
      previewMessage.textContent = [info, message].filter(Boolean).join(' · ');
    }
    updatePreview();
  }

  function updatePreview() {
    destination = slotAt(drag.x, drag.y);
    if (!destination) {
      marker.remove();
      return;
    }
    const {timeline, staff, offset, instant, reason, state} = destination;
    marker.style.setProperty('--agenda-top', (offset - gridStart) * pixelsPerMinute + 'px');
    const time = drag.label.format(instant);
    if (state) {
      const end = state.endsAt ?? instant + drag.duration * minute;
      const range = Number.isFinite(end) ? time + '–' + drag.label.format(end) : time;
      markerLabel.textContent = (state.state === 'available' ? 'Uygun' : 'Dolu') + ' · ' + range;
      marker.dataset.moveState = state.state;
    } else {
      const availability = calendar.dataset.movePreview === 'ready' ? 'Uygun değil' : staff?.name;
      markerLabel.textContent = [time, agendaWorkReasons[reason] || availability].filter(Boolean).join(' · ');
      if (reason || calendar.dataset.movePreview === 'ready') marker.dataset.moveState = 'unavailable';
      else delete marker.dataset.moveState;
    }
    marker.classList.toggle('agenda-calendar-drop-blocked', !state && Boolean(reason));
    if (marker.parentNode !== timeline) timeline.append(marker);
  }

  function edgeSpeed(distance) {
    return Math.max(0, Math.min(16, (36 - distance) / 2));
  }

  function scrollOnDrag() {
    if (!grid.isConnected) {
      finish(false);
      return;
    }
    if (drag.started) {
      const bounds = scroll.getBoundingClientRect(), {x, y} = drag;
      const beforeX = scroll.scrollLeft, beforeY = window.scrollY;
      if (y >= bounds.top && y < bounds.bottom && x >= bounds.left && x <= bounds.right) {
        scroll.scrollLeft += edgeSpeed(bounds.right - x) - edgeSpeed(x - bounds.left);
      }
      const speed = edgeSpeed(window.innerHeight - y) - edgeSpeed(y);
      if (speed) window.scrollBy(0, speed);
      if (scroll.scrollLeft !== beforeX || window.scrollY !== beforeY) updatePreview();
    }
    frame = requestAnimationFrame(scrollOnDrag);
  }

  function finish(commit) {
    const {button, row, staffId, currentStaffId, pointerId, started, previewRequest, bands} = drag;
    const next = destination;
    drag = destination = null;
    cancelAnimationFrame(frame);
    window.removeEventListener('keydown', onKey);
    window.removeEventListener('blur', cancelDrag);
    marker.remove();
    previewRequest?.abort();
    bands?.forEach(band => band.remove());
    if (preview) {
      delete calendar.dataset.movePreview;
      preview.hidden = true;
    }
    button.classList.remove('agenda-calendar-dragging');
    if (button.hasPointerCapture(pointerId)) button.releasePointerCapture(pointerId);
    if (!started) return;
    suppressClick = button;
    if (commit && next && (next.instant !== Date.parse(row.startsAt) || next.staff?.id !== staffId)) {
      onMove(row, new Date(next.instant).toISOString(), button, next.staff?.id, currentStaffId);
    }
  }

  function onKey(event) {
    if (event.key !== 'Escape' || !drag) return;
    event.preventDefault();
    finish(false);
  }

  function cancelDrag() {
    if (drag) finish(false);
  }

  grid.addEventListener('click', event => {
    if (suppressClick && event.detail && event.target.closest('.agenda-calendar-booking') === suppressClick) {
      event.preventDefault();
      event.stopPropagation();
    }
  }, true);
  grid.addEventListener('pointerdown', event => {
    if (!event.isPrimary || event.button !== 0 || drag) return;
    suppressClick = null;
    const button = event.target.closest('.agenda-calendar-movable');
    const source = movable.get(button);
    if (!source || (event.pointerType === 'touch' && !event.target.closest('.agenda-calendar-grip'))) return;
    const {row, staffId} = source;
    const branch = branches.get(String(row.branchId));
    const step = Number(branch?.slotStepMinutes) || 15;
    const clock = new Intl.DateTimeFormat('en-GB', {
      timeZone:branch?.timeZone || zone, hour:'2-digit', minute:'2-digit', hourCycle:'h23'
    });
    const label = new Intl.DateTimeFormat('tr-TR', {
      timeZone:zone, hour:'2-digit', minute:'2-digit', hourCycle:'h23'
    });
    drag = {button, row, staffId, pointerId:event.pointerId, x:event.clientX, y:event.clientY, step, clock, label, starts:new Map()};
    button.setPointerCapture(event.pointerId);
    window.addEventListener('keydown', onKey);
    window.addEventListener('blur', cancelDrag);
    frame = requestAnimationFrame(scrollOnDrag);
  });
  grid.addEventListener('pointermove', event => {
    if (drag?.pointerId !== event.pointerId) return;
    const firstMove = !drag.started;
    if (firstMove) {
      if (Math.hypot(event.clientX - drag.x, event.clientY - drag.y) < 6) return;
      drag.started = true;
      drag.button.classList.add('agenda-calendar-dragging');
    }
    drag.x = event.clientX;
    drag.y = event.clientY;
    if (firstMove && getMoveSlots) startMovePreview(drag);
    updatePreview();
  });
  grid.addEventListener('pointerup', event => {
    if (drag?.pointerId !== event.pointerId) return;
    if (drag.started) destination = slotAt(event.clientX, event.clientY);
    finish(true);
  });
  for (const type of ['pointercancel', 'lostpointercapture']) {
    grid.addEventListener(type, event => {
      if (drag?.pointerId === event.pointerId) finish(false);
    });
  }
}
