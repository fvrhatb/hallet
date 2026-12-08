'use strict';

(() => {
  const dayMs = 86400000;
  const zone = 'Europe/Istanbul';
  const number = new Intl.NumberFormat('tr-TR');
  const percent = new Intl.NumberFormat('tr-TR', {style:'percent',maximumFractionDigits:1});
  const todayFormat = new Intl.DateTimeFormat('en', {timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit'});
  const shortDate = new Intl.DateTimeFormat('tr-TR', {timeZone:'UTC',day:'numeric',month:'short'});
  const mediumDate = new Intl.DateTimeFormat('tr-TR', {timeZone:'UTC',dateStyle:'medium'});
  const monthDate = new Intl.DateTimeFormat('tr-TR', {timeZone:'UTC',month:'short',year:'2-digit'});
  const groupNames = {day:'Günlük',week:'Haftalık',month:'Aylık'};
  const statusLabels = {
    total:'Toplam', completed:'Tamamlandı', cancelled:'İptal edildi',
    no_show:'Gelmedi', other:'Bekliyor / onaylandı'
  };
  const statusKeys = ['completed','cancelled','no_show','other'];
  const asDate = value => new Date(`${value}T00:00:00Z`);

  function recentDates(days) {
    const parts = Object.fromEntries(todayFormat.formatToParts(new Date()).map(({type,value}) => [type,value]));
    const to = `${parts.year}-${parts.month}-${parts.day}`;
    const from = new Date(asDate(to).valueOf() - (days - 1) * dayMs).toISOString().slice(0,10);
    return {from,to};
  }

  function rangeLabel(from, to) {
    return from === to ? mediumDate.format(asDate(from)) : `${mediumDate.format(asDate(from))} – ${mediumDate.format(asDate(to))}`;
  }

  function make(tag, text, className) {
    const node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    if (className) node.className = className;
    return node;
  }

  function scaleFor(maximum) {
    const step = Math.max(1, maximum / 4);
    const base = 10 ** Math.floor(Math.log10(step));
    const increment = base * [1,2,5,10].find(unit => unit * base >= step);
    return {increment,ceiling:Math.ceil(maximum / increment) * increment};
  }

  function draw(canvas, points, series, status, selected, groupBy) {
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    const pen = canvas.getContext('2d');
    if (!width || !height || !pen) return null;
    const ratio = window.devicePixelRatio || 1;
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(height * ratio);
    pen.setTransform(canvas.width / width,0,0,canvas.height / height,0,0);
    const style = getComputedStyle(canvas);
    const colors = Object.fromEntries(series.map(key => [key,style.getPropertyValue(`--traffic-${key}`).trim()]));
    const max = Math.max(1,...points.map(point => point[status === 'all' ? 'total' : status]));
    const {increment,ceiling} = scaleFor(max);
    pen.font = "11px Poppins, 'Segoe UI', sans-serif";
    const left = Math.ceil(pen.measureText(number.format(ceiling)).width) + 12;
    const top = 15;
    const bottom = height - 28;
    const right = width - 10;
    const plotHeight = bottom - top;
    const stride = (right - left) / points.length;
    const barWidth = Math.min(40,stride * 0.7);

    pen.fillStyle = '#fff2eb';
    pen.fillRect(left + selected * stride,top,stride,plotHeight);
    pen.textAlign = 'right';
    pen.textBaseline = 'middle';
    for (let value = 0; value <= ceiling; value += increment) {
      const y = Math.round(bottom - plotHeight * value / ceiling) + 0.5;
      pen.strokeStyle = value === 0 ? '#a89080' : '#e5dcd7';
      pen.beginPath();
      pen.moveTo(left,y);
      pen.lineTo(right,y);
      pen.stroke();
      pen.fillStyle = '#655b59';
      pen.fillText(number.format(value),left - 8,y);
    }

    points.forEach((point,index) => {
      let y = bottom;
      for (const key of series) {
        const barHeight = plotHeight * point[key] / ceiling;
        if (!barHeight) continue;
        y -= barHeight;
        pen.fillStyle = colors[key];
        pen.fillRect(left + index * stride + (stride - barWidth) / 2,y,barWidth,barHeight);
      }
    });

    const dateFormat = groupBy === 'month' ? monthDate : shortDate;
    const tickCount = Math.min(points.length,Math.max(2,Math.floor((right - left) / 78)));
    pen.fillStyle = '#655b59';
    for (let tick = 0; tick < tickCount; tick++) {
      const index = tickCount === 1 ? 0 : Math.round(tick * (points.length - 1) / (tickCount - 1));
      const label = dateFormat.format(asDate(points[index].from));
      const half = pen.measureText(label).width / 2;
      const center = left + (index + 0.5) * stride;
      pen.textAlign = 'center';
      pen.fillText(label,Math.max(half + 2,Math.min(width - half - 2,center)),bottom + 16);
    }
    return {left,stride};
  }

  function create({request,onExpired}) {
    const element = name => document.getElementById(`traffic-${name}`);
    const view = element('view');
    const form = element('filter-form');
    const from = element('from');
    const to = element('to');
    const filterStatus = element('filter-status');
    const filterError = element('filter-error');
    const presets = view.querySelectorAll('[data-traffic-days]');
    const picker = element('business-picker');
    const pickerToggle = picker.querySelector('summary');
    const pickerQuery = element('business-query');
    const pickerResults = element('business-results');
    const pickerStatus = element('business-status');
    const pickerError = element('business-error');
    const pickerMore = element('business-more');
    const results = element('results');
    const loading = element('loading');
    const errorPanel = element('error');
    const announcement = element('announcement');
    const canvas = element('chart');
    const plot = element('plot');
    const chartTable = element('table-details');
    const previous = element('point-prev');
    const next = element('point-next');
    let started = false;
    let trafficRequest;
    let businessRequest;
    let applied;
    let business = null;
    let businessSearch;
    let cursor = null;
    let retryPage = false;
    let model;
    let visibleSeries = [];
    let pointIndex = 0;
    let geometry;

    function dateError(message = '', field) {
      filterError.textContent = message;
      filterError.hidden = !message;
      for (const input of [from,to]) {
        if (input === field) {
          input.setAttribute('aria-invalid','true');
          input.setAttribute('aria-describedby',filterError.id);
        } else {
          input.removeAttribute('aria-invalid');
          input.removeAttribute('aria-describedby');
        }
      }
      field?.focus();
    }

    function markPresets() {
      for (const button of presets) {
        const dates = recentDates(Number(button.dataset.trafficDays));
        button.setAttribute('aria-pressed',String(from.value === dates.from && to.value === dates.to));
      }
    }

    function setDates(days) {
      const dates = recentDates(days);
      from.value = dates.from;
      to.value = dates.to;
      dateError();
      markPresets();
    }

    function pick(nextBusiness) {
      business = nextBusiness;
      element('business-selection').textContent = business?.name || 'Tüm işletmeler';
      element('business-reset').hidden = !business;
      for (const button of pickerResults.querySelectorAll('button')) {
        button.setAttribute('aria-pressed',String(button.dataset.businessId === business?.id));
      }
    }

    async function searchBusinesses({append = false} = {}) {
      businessRequest?.abort();
      const controller = businessRequest = new AbortController();
      retryPage = append;
      pickerError.hidden = true;
      pickerMore.setAttribute('aria-disabled','true');
      pickerResults.setAttribute('aria-busy','true');
      const params = new URLSearchParams({section:'randevu-trafigi'});
      if (businessSearch) params.set('q',businessSearch);
      if (append && cursor) params.set('before',cursor);
      if (!append) {
        cursor = null;
        pickerResults.replaceChildren();
        pickerMore.hidden = true;
      }
      pickerStatus.textContent = append ? 'Daha fazla işletme yükleniyor…' : 'İşletmeler yükleniyor…';
      try {
        const payload = await request('/business-options?' + params,{signal:controller.signal});
        if (controller.signal.aborted) return;
        const list = document.createDocumentFragment();
        let firstChoice;
        for (const item of payload.businesses) {
          const row = make('li');
          const button = make('button',undefined,'traffic-business-choice');
          button.type = 'button';
          button.dataset.businessId = item.id;
          button.setAttribute('aria-pressed',String(item.id === business?.id));
          button.append(make('strong',item.name),make('span',item.slug,'muted'));
          button.addEventListener('click',() => applyBusiness(item));
          row.append(button);
          list.append(row);
          firstChoice ||= button;
        }
        pickerResults.append(list);
        cursor = payload.nextCursor;
        if (append && document.activeElement === pickerMore) {
          if (firstChoice) firstChoice.focus();
          else if (!cursor) pickerToggle.focus();
        }
        pickerMore.hidden = !cursor;
        pickerStatus.textContent = pickerResults.children.length
          ? `${number.format(pickerResults.children.length)} işletme gösteriliyor.`
          : 'İşletme bulunamadı. Farklı bir adla arayabilirsin.';
      } catch (error) {
        if (controller.signal.aborted) return;
        if (onExpired?.(error)) return;
        element('business-error-text').textContent = error.publicMessage || 'İşletmeler yüklenemedi.';
        pickerError.hidden = false;
        pickerStatus.textContent = '';
      } finally {
        if (businessRequest === controller) {
          businessRequest = undefined;
          pickerMore.removeAttribute('aria-disabled');
          pickerResults.setAttribute('aria-busy','false');
        }
      }
    }

    function applyBusiness(item) {
      pick(item);
      picker.open = false;
      pickerToggle.focus();
      form.requestSubmit();
    }

    function paint() {
      if (!model?.points.length || plot.hidden) return;
      geometry = draw(canvas,model.points,visibleSeries,model.status,pointIndex,model.range.groupBy);
    }

    function inspect(index) {
      const point = model?.points[index];
      if (!point) return;
      pointIndex = index;
      previous.setAttribute('aria-disabled',String(index === 0));
      next.setAttribute('aria-disabled',String(index === model.points.length - 1));
      element('point-date').textContent = rangeLabel(point.from,point.to);
      const keys = model.status === 'all' ? ['total',...visibleSeries] : visibleSeries;
      element('point-counts').textContent = keys.map(key => `${statusLabels[key]} ${number.format(point[key])}`).join(' · ');
      paint();
    }

    function setColumns(container, first, keys) {
      container.replaceChildren(...[first,...keys.map(key => statusLabels[key])].map(label => {
        const cell = make('th',label);
        cell.scope = 'col';
        return cell;
      }));
    }

    function renderTable(container, rows, keys, rowLabel, maxRank = 0) {
      const items = rows.map(item => {
        const row = make('tr');
        const title = make('th');
        title.scope = 'row';
        title.append(rowLabel(item));
        row.append(title);
        for (const key of keys) {
          const cell = make('td',number.format(item[key]));
          if (maxRank && key === keys[0]) {
            const bar = make('progress',undefined,'traffic-rank-bar');
            bar.setAttribute('aria-hidden','true');
            bar.max = maxRank;
            bar.value = item[key];
            cell.append(bar);
          }
          row.append(cell);
        }
        return row;
      });
      container.replaceChildren(...items);
    }

    function render(data) {
      model = data;
      visibleSeries = data.status === 'all' ? statusKeys : [data.status];
      results.dataset.trafficStatus = data.status;
      const {range,totals} = data;
      element('scope').textContent = `${data.business?.name || 'Tüm işletmeler'} · ${rangeLabel(range.from,range.to)}`;
      for (const key of ['total',...statusKeys]) element(key).textContent = number.format(totals[key]);
      const rate = element('rate');
      rate.hidden = !totals.total;
      rate.textContent = totals.total ? `${percent.format(totals.completed / totals.total)} tamamlanma` : '';
      element('chart-meta').textContent = `${groupNames[range.groupBy]} · ${number.format(totals.filtered)} randevu · İstanbul saati`;
      element('legend').replaceChildren(...visibleSeries.map(key => {
        const item = make('li');
        const dot = make('i',undefined,`traffic-swatch traffic-${key}`);
        dot.setAttribute('aria-hidden','true');
        item.append(dot,statusLabels[key]);
        return item;
      }));

      const keys = data.status === 'all' ? ['total',...visibleSeries] : visibleSeries;
      const empty = !totals.filtered;
      element('empty').hidden = !empty;
      element('empty-text').textContent = totals.total
        ? 'Bu dönemde seçilen durumda randevu bulunamadı.' : 'Bu dönemde randevu bulunamadı.';
      element('reset').textContent = emptyActionIsReset() ? 'Filtreleri sıfırla' : 'Tarih aralığını değiştir';
      plot.hidden = empty;
      setColumns(element('point-columns'),'Dönem',keys);
      renderTable(element('points'),data.points,keys,point => rangeLabel(point.from,point.to));

      const ranking = element('ranking');
      ranking.hidden = !data.businesses.length;
      element('ranking-meta').textContent = data.businesses.length < data.businessCount
        ? `${number.format(data.businessCount)} işletmenin ilk ${number.format(data.businesses.length)} tanesi` : `${number.format(data.businessCount)} işletme`;
      const maxRank = Math.max(1,...data.businesses.map(item => item[keys[0]]));
      setColumns(element('ranking-columns'),'İşletme',keys);
      renderTable(element('ranking-rows'),data.businesses,keys,item => {
        if (data.business?.id === item.id) return make('span',item.name);
        const button = make('button',item.name,'traffic-rank-button');
        button.type = 'button';
        button.setAttribute('aria-label',`${item.name} işletmesini filtrele`);
        button.addEventListener('click',() => applyBusiness(item));
        return button;
      },maxRank);
      results.hidden = false;
      if (!empty) inspect(0);
      announcement.textContent = empty ? element('empty-text').textContent : `${number.format(totals.filtered)} randevu gösteriliyor.`;
    }

    async function load(filters) {
      trafficRequest?.abort();
      const controller = trafficRequest = new AbortController();
      applied = filters;
      loading.hidden = false;
      errorPanel.hidden = true;
      results.setAttribute('aria-busy','true');
      results.hidden = true;
      announcement.textContent = 'Randevu trafiği yükleniyor…';
      const {from:begin,to:end,status,businessId} = filters;
      const params = new URLSearchParams({from:begin,to:end,status});
      if (businessId) params.set('businessId',businessId);
      try {
        const data = await request(`/appointment-traffic?${params}`,{signal:controller.signal});
        if (controller.signal.aborted) return;
        render(data);
      } catch (error) {
        if (controller.signal.aborted) return;
        if (onExpired?.(error)) return;
        announcement.textContent = '';
        element('error-text').textContent = error.publicMessage || 'Randevu trafiği yüklenemedi.';
        errorPanel.hidden = false;
      } finally {
        if (trafficRequest === controller) {
          trafficRequest = undefined;
          loading.hidden = true;
          results.setAttribute('aria-busy','false');
        }
      }
    }

    function submit(event) {
      event.preventDefault();
      const isoDate = /^\d{4}-\d{2}-\d{2}$/;
      if (!isoDate.test(from.value) || !from.validity.valid) return dateError('Geçerli bir başlangıç tarihi seç.',from);
      if (!isoDate.test(to.value) || !to.validity.valid) return dateError('Geçerli bir bitiş tarihi seç.',to);
      if (to.value < from.value) return dateError('Bitiş tarihi, başlangıç tarihinden önce olamaz.',to);
      if (asDate(to.value) - asDate(from.value) >= 366 * dayMs) return dateError('Tarih aralığı en fazla 366 gün olabilir.',to);
      dateError();
      void load({from:from.value,to:to.value,status:filterStatus.value,businessId:business?.id});
    }

    function emptyActionIsReset() {
      const defaults = recentDates(30);
      return applied.status !== 'all' || Boolean(applied.businessId) || applied.from !== defaults.from || applied.to !== defaults.to;
    }

    function clear() {
      started = false;
      trafficRequest?.abort();
      businessRequest?.abort();
      trafficRequest = businessRequest = undefined;
      applied = businessSearch = model = geometry = undefined;
      cursor = null;
      pointIndex = 0;
      chartTable.open = false;
      picker.open = false;
      pickerQuery.value = '';
      pickerStatus.textContent = '';
      pickerResults.replaceChildren();
      pickerResults.setAttribute('aria-busy','false');
      pickerMore.hidden = pickerError.hidden = true;
      pickerMore.removeAttribute('aria-disabled');
      element('business-error-text').textContent = '';
      pick(null);
      filterStatus.value = 'all';
      from.value = to.value = '';
      markPresets();
      dateError();
      announcement.textContent = '';
      element('error-text').textContent = '';
      for (const key of ['total',...statusKeys,'point-date','point-counts','scope','rate','chart-meta','ranking-meta','empty-text']) element(key).textContent = '';
      for (const key of ['legend','point-columns','points','ranking-columns','ranking-rows']) element(key).replaceChildren();
      canvas.width = 0;
      plot.hidden = results.hidden = errorPanel.hidden = loading.hidden = true;
      delete results.dataset.trafficStatus;
      results.setAttribute('aria-busy','false');
    }

    form.addEventListener('submit',submit);
    for (const input of [from,to]) input.addEventListener('input',() => {dateError();markPresets();});
    for (const button of presets) button.addEventListener('click',() => {
      setDates(Number(button.dataset.trafficDays));
      form.requestSubmit();
    });
    element('retry').addEventListener('click',() => {
      element('apply').focus({preventScroll:true});
      if (applied) void load(applied);
    });
    element('reset').addEventListener('click',() => {
      if (!emptyActionIsReset()) return from.focus();
      setDates(30);
      filterStatus.value = 'all';
      pick(null);
      element('apply').focus();
      form.requestSubmit();
    });
    picker.addEventListener('toggle',() => {
      if (picker.open) {
        if (businessSearch === undefined) {
          businessSearch = pickerQuery.value.trim();
          void searchBusinesses();
        }
      } else if (businessRequest) {
        businessRequest.abort();
        businessSearch = undefined;
      }
    });
    element('business-form').addEventListener('submit',event => {
      event.preventDefault();
      businessSearch = pickerQuery.value.trim();
      void searchBusinesses();
    });
    element('business-reset').addEventListener('click',() => applyBusiness(null));
    element('business-retry').addEventListener('click',() => {
      pickerQuery.focus();
      void searchBusinesses({append:retryPage});
    });
    pickerMore.addEventListener('click',() => {
      if (!businessRequest && cursor) void searchBusinesses({append:true});
    });

    previous.addEventListener('click',() => inspect(pointIndex - 1));
    next.addEventListener('click',() => inspect(pointIndex + 1));
    canvas.addEventListener('click',event => {
      if (geometry) inspect(Math.floor((event.offsetX - geometry.left) / geometry.stride));
    });
    new ResizeObserver(paint).observe(canvas);
    document.fonts?.ready.then(paint);

    return {
      open() {
        if (started) return;
        started = true;
        setDates(30);
        form.requestSubmit();
      },
      clear
    };
  }

  window.halletPlatformTraffic = {create};
})();
