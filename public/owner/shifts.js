'use strict';

let renderedShiftOverview;

function renderOwnerShifts({ overview, api, el, action, field, control, selection, onWeeklySaving, onWeeklySaved }) {
  const target = document.getElementById('shift-body');
  const lastBranch = target.querySelector('select[name="branchId"]')?.value;
  const lastStaff = target.querySelector('select[name="resourceId"]')?.value;
  const lastTab = target.querySelector('[role="tab"][aria-selected="true"]')?.dataset.shiftMode;
  if (renderedShiftOverview === overview && target.childElementCount &&
      (!selection || (selection.branchId === lastBranch && selection.resourceId === lastStaff && lastTab === 'weekly'))) return;
  renderedShiftOverview = overview;
  let activeTab = selection ? 'weekly' : lastTab || 'weekly';
  const endpoint = 'owner/schedule';
  const weekdays = ['Pazartesi', 'Salı', 'Çarşamba', 'Perşembe', 'Cuma', 'Cumartesi', 'Pazar'];
  const formatter = new Intl.DateTimeFormat('tr-TR', { dateStyle: 'long', timeZone: 'UTC' });
  const dateText = date => formatter.format(new Date(`${date}T00:00:00Z`));
  const minuteText = minute => `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`;
  const branch = el('select');
  branch.name = 'branchId';
  const staff = el('select');
  staff.name = 'resourceId';
  const toolbar = el('div', undefined, 'shift-toolbar');
  for (const [label, select] of [['Şube', branch], ['Personel', staff]]) {
    const wrapper = field(label, select);
    toolbar.append(wrapper);
  }
  const content = el('div');
  target.replaceChildren(toolbar, content);
  const isCurrent = () => target.contains(content);
  let loadVersion = 0;

  function setOptions(select, entries, selected) {
    select.replaceChildren(...entries.map(entry => {
      const option = el('option', entry.name);
      option.value = String(entry.id);
      return option;
    }));
    if ([...select.options].some(option => option.value === selected)) select.value = selected;
    select.disabled = entries.length === 0;
  }

  function showState(message, { loading = false, retry = false } = {}) {
    const box = el('div', undefined, loading ? 'shift-state shift-state-loading' : 'shift-state');
    const caption = el('p', message);
    caption.setAttribute('role', retry ? 'alert' : 'status');
    box.append(caption);
    if (loading) {
      const placeholder = el('div', undefined, 'shift-placeholder loading-sheen');
      placeholder.setAttribute('aria-hidden', 'true');
      box.append(placeholder, placeholder.cloneNode(), placeholder.cloneNode());
    }
    const retryButton = retry ? action('Yeniden dene', load) : undefined;
    if (retryButton) box.append(retryButton);
    content.replaceChildren(box);
    return retryButton;
  }

  function setStaff(selected) {
    setOptions(staff, overview.staff.filter(person => person.active && person.branchIds.some(id => String(id) === branch.value)), selected);
    return load();
  }

  async function load() {
    const version = ++loadVersion;
    if (!branch.value) { showState('Aktif şube yok.'); return; }
    if (!staff.value) { showState('Bu şubede aktif personel yok. Ekip bölümünden personel atayın.'); return; }
    const scope = { branchId: branch.value, resourceId: staff.value };
    const retryHadFocus = content.contains(document.activeElement);
    const restoreRetryFocus = element => {
      if (retryHadFocus && document.activeElement === document.body && !target.closest('section')?.hidden) element.focus();
    };
    showState('Vardiya ve izinler yükleniyor…', { loading: true });
    try {
      const schedule = await api(`${endpoint}?${new URLSearchParams(scope)}`);
      if (isCurrent() && version === loadVersion) {
        renderSchedule(schedule, scope);
        restoreRetryFocus(staff);
      }
    } catch (error) {
      if (isCurrent() && version === loadVersion) restoreRetryFocus(showState(error.message, { retry: true }));
    }
  }

  function formSection(title, id, description) {
    const form = el('form', undefined, 'shift-form');
    const heading = el('h3', title);
    heading.id = `${id}-title`;
    form.setAttribute('aria-labelledby', heading.id);
    const fields = el('fieldset');
    fields.setAttribute('aria-labelledby', heading.id);
    const error = el('p', '', 'notice error');
    error.id = `${id}-error`;
    error.setAttribute('role', 'alert');
    const note = el('p', '', 'notice success');
    note.setAttribute('role', 'status');
    const actions = el('div', undefined, 'shift-form-actions');
    form.append(heading, el('p', description, 'shift-section-copy'), fields, error, actions, note);
    return { form, fields, error, note, actions };
  }

  function clearMessages({ form, error, note }) {
    error.textContent = note.textContent = '';
    for (const input of form.querySelectorAll('[aria-invalid]')) {
      input.removeAttribute('aria-invalid');
      input.removeAttribute('aria-describedby');
    }
  }

  function invalid(section, message, input) {
    section.error.textContent = message;
    input.setAttribute('aria-invalid', 'true');
    input.setAttribute('aria-describedby', section.error.id);
    input.focus();
    return null;
  }

  function intervalEditor(title, addLabel, section, addName = addLabel, recurring = false) {
    const group = el('fieldset', undefined, 'shift-interval-card');
    const rows = el('div', undefined, 'shift-interval-rows');
    const header = el('div', undefined, 'shift-interval-header');
    const status = el('span', undefined, 'shift-interval-status');
    const empty = el('p', 'Çalışma aralığı ekleyin.', 'shift-section-copy');
    const add = action(addLabel, () => {
      clearMessages(section);
      const row = timeRow();
      rows.append(row);
      updateLabels();
      row.querySelector('input').focus();
    }, 'secondary shift-add-range');
    add.setAttribute('aria-label', addName);
    header.append(el('span', title, 'shift-day-name'));
    if (recurring) header.append(status);
    group.append(el('legend', title, 'sr-only'), header, rows);
    if (!recurring) group.append(empty);
    group.append(add);

    function updateLabels() {
      const count = rows.childElementCount;
      empty.hidden = count > 0;
      if (recurring) {
        group.classList.toggle('shift-day-active', count > 0);
        status.textContent = count ? count + ' aralık' : 'Vardiya yok';
      }
      [...rows.children].forEach((row, index) => {
        row.children[0].firstChild.textContent = count===1 ? 'Başlangıç' : `Başlangıç ${index + 1}`;
        row.children[1].firstChild.textContent = count===1 ? 'Bitiş' : `Bitiş ${index + 1}`;
        row.lastChild.setAttribute('aria-label', `${title}, ${index + 1}. aralığı kaldır`);
      });
    }

    function timeRow(interval) {
      const row = el('div', undefined, 'shift-interval-row');
      const start = control('start', interval ? minuteText(interval.startMinute) : '');
      const end = control('end', interval ? minuteText(interval.endMinute) : '');
      start.placeholder = '09:00';
      end.placeholder = '18:00';
      for (const input of [start, end]) {
        input.maxLength = 5;
        input.autocomplete = 'off';
      }
      row.append(field('', start), field('', end), action('Kaldır', () => {
        clearMessages(section);
        row.remove();
        updateLabels();
        add.focus();
      }, 'secondary shift-remove-range'));
      return row;
    }

    function replace(hours) {
      rows.replaceChildren(...hours.map(timeRow));
      updateLabels();
    }

    function parseMinute(input) {
      const match = /^(\d{1,2}):([0-5]\d)$/.exec(input.value.trim());
      return match ? Number(match[1]) * 60 + Number(match[2]) : NaN;
    }

    function read() {
      const intervals = [];
      for (const row of rows.children) {
        const [start, end] = row.querySelectorAll('input');
        const startMinute = parseMinute(start), endMinute = parseMinute(end);
        if (!(startMinute >= 0 && startMinute < 1440)) return invalid(section, 'Başlangıç saatini SS:DD biçiminde girin.', start);
        if (!(endMinute > 0 && endMinute <= 1440)) return invalid(section, 'Bitiş saatini SS:DD biçiminde girin. Gece yarısı için 24:00 yazın.', end);
        if (endMinute <= startMinute) return invalid(section, 'Bitiş saati başlangıçtan sonra olmalı.', end);
        intervals.push({ start, hours: { startMinute, endMinute } });
      }
      intervals.sort((first, second) => first.hours.startMinute - second.hours.startMinute);
      for (let i = 1; i < intervals.length; i++) {
        if (intervals[i].hours.startMinute < intervals[i - 1].hours.endMinute) {
          return invalid(section, 'Aynı güne ait çalışma aralıkları çakışıyor.', intervals[i].start);
        }
      }
      return intervals.map(interval => interval.hours);
    }

    return { group, add, replace, read };
  }

  function renderSchedule(initial, scope) {
    let schedule = initial;
    let saving = false;
    const workspace = el('div', undefined, 'shift-workspace');
    const tabs = el('div', undefined, 'shift-tabs');
    tabs.setAttribute('role', 'tablist');
    tabs.setAttribute('aria-label', 'Vardiya ve izin görünümleri');
    const weekly = formSection('Haftalık çalışma saatleri', 'shift-weekly',
      'Tekrarlanan vardiyaları günlere ekleyin. Gece yarısında biten aralık için 24:00 yazın.');
    const dated = formSection('Tarihe özel vardiya', 'shift-dated',
      'Özel vardiya, seçilen günün haftalık saatlerinin yerine geçer.');
    const leave = formSection('İzin günleri', 'shift-leave',
      'İzin, seçilen günde yeni randevu alınmasını engeller. Mevcut randevular ajandada kalır.');
    const sections = [weekly, dated, leave];
    const weeklyGroups = weekdays.map(day => intervalEditor(day, 'Aralık ekle', weekly, `${day} için aralık ekle`, true));
    const weekList = el('div', undefined, 'shift-weekdays');
    const weekCount = el('p', undefined, 'shift-week-count');
    weekCount.setAttribute('role', 'status');
    weekList.append(...weeklyGroups.map(entry => entry.group));
    weekly.fields.append(weekCount, weekList);
    const datedGroup = intervalEditor('Vardiya aralıkları', 'Tarihe özel aralık ekle', dated);
    const date = control('date', '', 'date');
    const leaveDate = control('date', '', 'date');
    for (const input of [date, leaveDate]) {
      input.required = true;
      input.min = '1000-01-01';
      input.max = '9999-12-31';
    }
    dated.fields.append(field('Vardiya tarihi', date), datedGroup.group);
    leave.fields.append(field('İzin tarihi', leaveDate));
    const datedList = el('div');
    const leaveList = el('div');
    const modes = [
      { key:'weekly', label:'Haftalık vardiya', section:weekly },
      { key:'dated', label:'Tarihe özel vardiya', short:'Özel vardiya', section:dated, list:datedList, history:'Kayıtlı özel vardiyalar' },
      { key:'leave', label:'İzin günleri', section:leave, list:leaveList, history:'Kayıtlı izinler' }
    ];
    workspace.append(tabs);
    for (const mode of modes) {
      const tab = mode.tab = action(mode.short || mode.label, () => selectMode(mode.key), 'shift-tab');
      tab.dataset.shiftMode = mode.key;
      tab.id = `shift-tab-${mode.key}`;
      tab.setAttribute('role', 'tab');
      tab.setAttribute('aria-label', mode.label);
      const panel = mode.panel = el('div', undefined, 'shift-mode shift-mode-'+mode.key);
      panel.id = `shift-mode-${mode.key}`;
      panel.setAttribute('role', 'tabpanel');
      panel.setAttribute('aria-labelledby', tab.id);
      tab.setAttribute('aria-controls', panel.id);
      panel.append(mode.section.form);
      if (mode.list) {
        const history = el('div', undefined, 'shift-history');
        history.append(el('h3', mode.history), mode.list);
        panel.append(history);
      }
      tabs.append(tab);
      workspace.append(panel);
    }

    function selectMode(key, focus = false) {
      activeTab = key;
      for (const {key,tab,panel} of modes) {
        const selected = key === activeTab;
        tab.setAttribute('aria-selected', String(selected));
        tab.tabIndex = selected ? 0 : -1;
        panel.hidden = !selected;
        if (focus && selected) tab.focus();
      }
    }

    tabs.addEventListener('keydown', event => {
      const current = modes.findIndex(mode => mode.tab === event.target);
      if (current < 0) return;
      const last = modes.length - 1;
      const destination = { ArrowRight:(current+1)%modes.length, ArrowLeft:(current+last)%modes.length, Home:0, End:last }[event.key];
      if (!Number.isInteger(destination)) return;
      event.preventDefault();
      selectMode(modes[destination].key, true);
    });
    selectMode(activeTab);

    function submitButton(section, text) {
      const button = el('button', text, 'button primary');
      button.type = 'submit';
      section.actions.append(button);
      section.form.addEventListener('input', () => clearMessages(section));
      return button;
    }

    const weeklySave = submitButton(weekly, 'Haftalık saatleri kaydet');
    const datedSave = submitButton(dated, 'Vardiyayı kaydet');
    const leaveSave = submitButton(leave, 'İzin ekle');
    weekly.actions.classList.add('shift-weekly-actions');
    weekly.actions.prepend(weekly.note);
    const saveButtons = [weeklySave, datedSave, leaveSave];

    function renderWeek() {
      weeklyGroups.forEach((group, weekday) => group.replace(schedule.hours.filter(interval => Number(interval.weekday) === weekday)));
      weekCount.textContent = new Set(schedule.hours.map(interval => Number(interval.weekday))).size + ' kayıtlı çalışma günü';
    }

    function renderDate() {
      const entry = schedule.overrides.find(override => override.date === date.value);
      datedGroup.group.disabled = !date.value;
      datedGroup.replace(entry?.hours || []);
    }

    function dateRecord(iso) {
      const item = el('li', undefined, 'shift-history-record');
      const copy = el('div');
      const time = el('time', dateText(iso));
      time.dateTime = iso;
      const title = el('strong');
      title.append(time);
      copy.append(title);
      item.append(copy);
      return { item, copy };
    }

    function renderExceptions() {
      const overrides = el('ul', undefined, 'shift-history-list');
      for (const { date: iso, hours } of schedule.overrides) {
        const { item, copy } = dateRecord(iso);
        copy.append(el('p', hours.map(range => `${minuteText(range.startMinute)}–${minuteText(range.endMinute)}`).join(', ')));
        const edit = action('Düzenle', () => {
          clearMessages(dated);
          date.value = iso;
          renderDate();
          date.focus();
        });
        edit.setAttribute('aria-label', `${dateText(iso)} vardiyasını düzenle`);
        const remove = action('Kaldır', () => update(dated, 'DELETE', { date: iso, kind: 'shift' }, 'Vardiya kaldırıldı.', remove, date));
        remove.setAttribute('aria-label', `${dateText(iso)} vardiyasını kaldır`);
        const actions = el('div', undefined, 'shift-history-actions');
        actions.append(edit, remove);
        item.append(actions);
        overrides.append(item);
      }
      datedList.replaceChildren(overrides.childElementCount ? overrides : el('p', 'Tarihe özel vardiya yok.', 'shift-section-copy'));

      const daysOff = el('ul', undefined, 'shift-history-list');
      for (const iso of schedule.daysOff) {
        const { item } = dateRecord(iso);
        const remove = action('Kaldır', () => update(leave, 'DELETE', { date: iso }, 'İzin kaldırıldı.', remove, leaveDate));
        remove.setAttribute('aria-label', `${dateText(iso)} iznini kaldır`);
        item.append(remove);
        daysOff.append(item);
      }
      leaveList.replaceChildren(daysOff.childElementCount ? daysOff : el('p', 'Kayıtlı izin günü yok.', 'shift-section-copy'));
    }

    function setBusy(busy) {
      saving = busy;
      branch.disabled = staff.disabled = busy;
      for (const section of sections) section.fields.disabled = busy;
      for (const button of [...saveButtons, ...datedList.querySelectorAll('button'), ...leaveList.querySelectorAll('button')]) button.disabled = busy;
    }

    async function update(section, method, changes, message, trigger, successFocus = trigger) {
      if (saving) return;
      clearMessages(section);
      const hadFocus = section.form.contains(document.activeElement) || trigger === document.activeElement;
      let focus = trigger;
      setBusy(true);
      const finishLoading = section === weekly ? onWeeklySaving?.(section.fields) : undefined;
      section.note.textContent = finishLoading ? 'Haftalık vardiya kaydediliyor…' : 'İşleniyor…';
      try {
        schedule = await api(endpoint, { method, body: { ...scope, ...changes } });
        if (section === weekly) onWeeklySaved?.();
        if (!isCurrent()) return;
        if (section === weekly) renderWeek();
        else {
          renderExceptions();
          if (section === dated && date.value === changes.date) renderDate();
          if (section === leave && method === 'POST') leaveDate.value = '';
        }
        section.note.textContent = message;
        focus = successFocus;
      } catch (error) {
        if (isCurrent()) {
          section.note.textContent = '';
          section.error.textContent = error.message;
        }
      } finally {
        finishLoading?.();
        if (isCurrent()) {
          setBusy(false);
          if (hadFocus && document.activeElement === document.body && !target.closest('section')?.hidden &&
            !focus.closest('[role="tabpanel"]')?.hidden) focus.focus();
        }
      }
    }

    weekly.form.onsubmit = event => {
      event.preventDefault();
      clearMessages(weekly);
      const hours = [];
      for (const [weekday, group] of weeklyGroups.entries()) {
        const intervals = group.read();
        if (!intervals) return;
        hours.push(...intervals.map(interval => ({ weekday, ...interval })));
      }
      return update(weekly, 'PUT', { hours }, 'Haftalık saatler kaydedildi.', weeklySave);
    };
    date.onchange = renderDate;
    dated.form.onsubmit = event => {
      event.preventDefault();
      clearMessages(dated);
      const hours = datedGroup.read();
      if (!hours) return;
      if (!hours.length) return invalid(dated, 'Tarihe özel vardiya için en az bir çalışma aralığı ekleyin.', datedGroup.add);
      return update(dated, 'PUT', { date: date.value, hours }, 'Vardiya kaydedildi.', datedSave);
    };
    leave.form.onsubmit = event => {
      event.preventDefault();
      clearMessages(leave);
      if (schedule.daysOff.includes(leaveDate.value)) return invalid(leave, 'Bu tarih için izin zaten kayıtlı.', leaveDate);
      return update(leave, 'POST', { date: leaveDate.value }, 'İzin eklendi.', leaveSave, leaveDate);
    };

    renderWeek();
    renderDate();
    renderExceptions();
    content.replaceChildren(workspace);
  }

  setOptions(branch, overview.branches.filter(entry => entry.active), selection?.branchId ?? lastBranch);
  branch.onchange = () => setStaff(staff.value);
  staff.onchange = load;
  return setStaff(selection?.resourceId ?? lastStaff);
}
