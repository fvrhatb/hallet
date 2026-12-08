(() => {
  'use strict';

  const endpoint = 'owner/campaigns';
  const labels = {draft:'Taslak',scheduled:'Planlandı',active:'Yayında',paused:'Duraklatıldı',ended:'Sona erdi'};
  const weekdays = ['Pazartesi','Salı','Çarşamba','Perşembe','Cuma','Cumartesi','Pazar'];
  const number = new Intl.NumberFormat('tr-TR',{maximumFractionDigits:2});

  function node(tag, text, className) {
    const element = document.createElement(tag);
    if (text !== undefined) element.textContent = text;
    if (className) element.className = className;
    return element;
  }

  function button(text, click, style='secondary') {
    const element = node('button',text,'button ' + style);
    element.type = 'button';
    element.onclick = click;
    return element;
  }

  function label(text, control) {
    const element = node('label',undefined,'field');
    element.append(node('span',text),control);
    return element;
  }

  function input(name, type, value='') {
    return Object.assign(node('input'),{name,type,value});
  }

  function select(name, choices, value='') {
    const element = node('select');
    element.name = name;
    for (const [id,text] of choices) element.append(Object.assign(node('option',text),{value:id}));
    element.value = value;
    return element;
  }

  function money(amount, currency='TRY') {
    return bookingApi.price({price:amount,priceMode:'fixed',currency});
  }

  function localDate(instant, zone) {
    const format = new Intl.DateTimeFormat('sv-SE',{
      timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'
    });
    return format.format(instant).replace(' ','T');
  }

  function windowLabel(campaign, zone) {
    const format = new Intl.DateTimeFormat('tr-TR',{timeZone:zone,dateStyle:'medium',timeStyle:'short'});
    const dateAndTime = instant => format.format(new Date(instant));
    return dateAndTime(campaign.startsAt) + ' – ' + dateAndTime(campaign.endsAt);
  }

  function recurrenceLabel(campaign) {
    const parts = [];
    if (campaign.weekdays?.length) parts.push(campaign.weekdays.map(day=>weekdays[day-1]).join(', '));
    if (campaign.startTime && campaign.endTime) parts.push(campaign.startTime + '–' + campaign.endTime);
    return parts.join(' · ');
  }

  function scopeLabel(ids, rows, all) {
    if (!ids?.length) return all;
    return ids.map(id=>rows.find(row=>String(row.id)===String(id))?.name).filter(Boolean).join(', ') || 'Seçili kayıtlar';
  }

  function descriptionOf(campaign) {
    return campaign.kind==='percent' ? '%' + number.format(Number(campaign.value)) + ' indirim' : money(campaign.value) + ' indirim';
  }

  function campaignInput(campaign, state=campaign.state) {
    return {
      ...(campaign.id == null ? {} : {id:String(campaign.id),expectedRevision:campaign.revision}),
      title:campaign.title,description:campaign.description || '',kind:campaign.kind,value:String(campaign.value),
      startsAt:campaign.startsLocal,endsAt:campaign.endsLocal,basis:campaign.basis,weekdays:campaign.weekdays || [],
      startTime:campaign.startTime || null,endTime:campaign.endTime || null,
      branchIds:(campaign.branchIds || []).map(String),serviceIds:(campaign.serviceIds || []).map(String),state
    };
  }

  function eligibleOffers(overview, branchIds, serviceIds, kind) {
    const branches = new Map(overview.branches.filter(branch=>branch.active).map(branch=>[String(branch.id),branch.name]));
    return overview.services.filter(service=>service.active && (!serviceIds.length || serviceIds.includes(String(service.id))))
      .flatMap(service=>service.offers.filter(offer=>offer.active && offer.priceMode==='fixed' && Number(offer.price)>0 &&
        (kind !== 'amount' || (offer.currency || 'TRY') === 'TRY') &&
        branches.has(String(offer.branchId)) && (!branchIds.length || branchIds.includes(String(offer.branchId))))
        .map(offer=>({...offer,name:service.name + ' · ' + branches.get(String(offer.branchId))})));
  }

  function choices(title, entries, selected, allText) {
    const checked = new Set((selected || []).map(String));
    const group = node('fieldset',undefined,'campaign-choices');
    const grid = node('div',undefined,'campaign-choice-items');
    group.append(node('legend',title),node('p',allText,'muted'),grid);
    const inputs = entries.map(({id,name})=>{
      const box = input('', 'checkbox', String(id));
      box.checked = checked.has(String(id));
      const item = node('label',undefined,'campaign-choice');
      item.append(box,node('span',name));
      grid.append(item);
      return box;
    });
    return {group,values:()=>inputs.filter(box=>box.checked).map(box=>box.value)};
  }

  function mount(root, {request, readOverview, openEditor}) {
    const body = root.querySelector('#campaigns-body');
    const add = root.querySelector('#add-campaign');
    const status = root.querySelector('#campaigns-status');
    const conflict = root.querySelector('#campaigns-conflict');
    const heading = root.querySelector('#campaigns-title');
    let data, current, stateWrite, generation = 0;

    function clear() {
      generation++;
      current?.abort();
      stateWrite = null;
      data = null;
      add.disabled = true;
      status.textContent = '';
      conflict.textContent = '';
      conflict.hidden = true;
      body.replaceChildren();
    }

    function showNotice(message, retry) {
      const box = node('div',undefined,'campaign-notice');
      const text = node('p',message);
      text.setAttribute('role',retry?'alert':'status');
      box.append(text);
      if (retry) box.append(button('Yeniden dene',retry));
      body.replaceChildren(box);
    }

    function render() {
      const overview = readOverview();
      add.disabled = false;
      if (!data.campaigns.length) {
        body.replaceChildren(node('p','Henüz kampanyanız yok. İlk indiriminizi oluşturmak için Kampanya ekle’yi seçin.','campaign-notice'));
        return;
      }
      const list = node('div',undefined,'campaign-list');
      for (const campaign of data.campaigns) {
        const card = node('article',undefined,'campaign-card');
        const header = node('div',undefined,'campaign-card-heading');
        const badge = node('span',labels[campaign.status] || labels[campaign.state] || 'Yayında','campaign-status');
        badge.dataset.status = campaign.status;
        const discount = node('p',descriptionOf(campaign),'campaign-discount');
        header.append(discount,badge);
        card.append(header,node('h3',campaign.title));
        if (campaign.description) card.append(node('p',campaign.description,'muted'));
        const details = node('dl',undefined,'campaign-details');
        const detailsRow = (term, value) => details.append(node('dt',term),node('dd',value));
        detailsRow(campaign.basis==='booking'?'Rezervasyon zamanı':'Randevu zamanı',windowLabel(campaign,data.timeZone));
        const recurrence = recurrenceLabel(campaign);
        if (recurrence) detailsRow('Gün ve saat',recurrence);
        detailsRow('Şubeler',scopeLabel(campaign.branchIds,overview.branches,'Tüm şubeler'));
        detailsRow('Hizmetler',scopeLabel(campaign.serviceIds,overview.services,'Tüm sabit fiyatlı hizmetler'));
        card.append(details);
        const stats = campaign.stats;
        if (stats) {
          const metrics = node('dl',undefined,'campaign-stats');
          const amounts = (stats.discounts || []).map(({currency,amount})=>money(amount,currency));
          for (const [name,value] of [['Randevu',stats.bookings],['Tamamlanan',stats.completed],['İptal',stats.cancelled],
            ['Tamamlananlarda indirim',amounts.join(' + ') || money(0)]]) {
            const metric = node('div');
            metric.append(node('dt',name),node('dd',String(value ?? 0)));
            metrics.append(metric);
          }
          card.append(metrics);
        }
        const actions = node('div',undefined,'campaign-actions');
        const edit = button('Düzenle',()=>open(campaign));
        edit.setAttribute('aria-label',campaign.title+' kampanyasını düzenle');
        actions.append(edit);
        if (campaign.status!=='ended') {
          const active = campaign.state==='published';
          const verb = active?'Duraklat':campaign.state==='paused'?'Yeniden yayınla':'Yayınla';
          const stateButton = button(verb,()=>changeState(campaign,active?'paused':'published',actions,stateButton));
          stateButton.setAttribute('aria-label',campaign.title+' kampanyasını '+verb.toLocaleLowerCase('tr-TR'));
          actions.append(stateButton);
        }
        card.append(actions);
        list.append(card);
      }
      body.replaceChildren(list);
    }

    async function load({message}={}) {
      clear();
      if (message) {
        conflict.hidden = false;
        conflict.textContent = message;
      }
      const controller = new AbortController();
      current = controller;
      showNotice('Kampanyalar yükleniyor…');
      try {
        const result = await request(endpoint,{signal:controller.signal});
        if (controller.signal.aborted) return;
        data = result;
        render();
      } catch (error) {
        if (!controller.signal.aborted) showNotice(error.message,load);
      }
    }

    function campaignChanged(error) {
      return error.status===409 && error.code==='CAMPAIGN_CHANGED';
    }

    async function reloadAfterConflict(error) {
      heading.focus({preventScroll:true});
      await load({message:error.message});
    }

    async function changeState(campaign, state, actions, source) {
      if (stateWrite) return;
      const marker = generation;
      const payload = campaignInput(campaign,state);
      const error = node('p',undefined,'form-error');
      error.setAttribute('role','alert');
      actions.parentElement.querySelector('.form-error')?.remove();
      actions.after(error);
      if (state==='published' && !eligibleOffers(readOverview(),payload.branchIds,payload.serviceIds,payload.kind).length) {
        error.textContent = 'Kampanyayı yayınlamak için kapsamına sabit fiyatlı bir hizmet ekleyin.';
        return;
      }
      const active = {};
      const controls = [add,...body.querySelectorAll('button')];
      stateWrite = active;
      for (const control of controls) control.disabled = true;
      try {
        const result = await request(endpoint,{method:'PUT',body:payload});
        if (marker!==generation) return;
        data = result;
        render();
        status.textContent = state==='published' ? 'Kampanya yayınlandı.' : 'Kampanya duraklatıldı.';
        const next = [...body.querySelectorAll('button')].find(button=>button.getAttribute('aria-label')===campaign.title+' kampanyasını düzenle');
        next?.focus({preventScroll:true});
      } catch (failure) {
        if (marker===generation) {
          if (campaignChanged(failure)) await reloadAfterConflict(failure);
          else error.textContent = failure.message;
        }
      } finally {
        if (stateWrite===active) {
          stateWrite = null;
          for (const control of controls) control.disabled = false;
        }
        if (source.isConnected && document.activeElement===document.body) source.focus({preventScroll:true});
      }
    }

    function open(campaign) {
      if (!data) return;
      const marker = generation;
      const overview = readOverview();
      const form = node('div',undefined,'campaign-editor');
      const basics = node('section',undefined,'campaign-editor-group');
      const title = input('title','text',campaign?.title);
      title.required = true;
      title.maxLength = 100;
      title.placeholder = 'Örn. Salı saç kesimi indirimi';
      const description = Object.assign(node('textarea'),{
        name:'description',value:campaign?.description || '',maxLength:500,rows:2,placeholder:'Müşterinin göreceği kısa açıklama'
      });
      const columns = node('div',undefined,'campaign-editor-columns');
      const kind = select('kind',[['percent','Yüzde indirimi'],['amount','Sabit TL indirimi']],campaign?.kind || 'percent');
      const value = input('value','number',campaign?.value);
      Object.assign(value,{required:true,min:'0.01',step:'0.01',placeholder:'Örn. 20'});
      columns.append(label('İndirim türü',kind),label('İndirim değeri',value));
      basics.append(label('Kampanya adı',title),label('Açıklama',description),columns);

      const timing = node('section',undefined,'campaign-editor-group');
      const basis = select('basis',[['appointment','Randevunun başlangıç zamanı'],['booking','Rezervasyonun yapıldığı an']],campaign?.basis || 'appointment');
      const now = new Date();
      const startsAt = input('startsAt','datetime-local',campaign?.startsLocal || localDate(now,data.timeZone));
      const endsAt = input('endsAt','datetime-local',campaign?.endsLocal || localDate(new Date(+now+7*86400000),data.timeZone));
      startsAt.required = endsAt.required = true;
      const dates = node('div',undefined,'campaign-editor-columns');
      dates.append(label('Başlangıç',startsAt),label('Bitiş',endsAt));
      const days = choices('Haftanın günleri',weekdays.map((name,index)=>({id:index+1,name})),campaign?.weekdays,
        'Gün seçmezseniz kampanya tüm günlerde geçerlidir.');
      const hours = node('div',undefined,'campaign-editor-columns');
      const startTime = input('startTime','time',campaign?.startTime || '');
      const endTime = input('endTime','time',campaign?.endTime || '');
      hours.append(label('Günlük başlangıç saati',startTime),label('Günlük bitiş saati',endTime));
      timing.append(node('h3','Geçerlilik'),label('Esas alınacak zaman',basis),dates,
        node('p','Saat dilimi · '+data.timeZone,'muted'),days.group,hours);

      const permittedBranches = overview.branches.filter(branch=>branch.active || campaign?.branchIds?.map(String).includes(String(branch.id)));
      const permittedServices = overview.services.filter(service=>service.active || campaign?.serviceIds?.map(String).includes(String(service.id)))
        .map(service=>({...service,name:service.offers.some(offer=>offer.active && offer.priceMode==='fixed')?service.name:service.name+' · sabit fiyat yok'}));
      const branches = choices('Şubeler',permittedBranches,campaign?.branchIds,'Şube seçmezseniz tüm şubeler kapsama girer.');
      const services = choices('Hizmetler',permittedServices,campaign?.serviceIds,'Hizmet seçmezseniz tüm sabit fiyatlı hizmetler kapsama girer.');
      const targets = node('section',undefined,'campaign-editor-group');
      targets.append(node('h3','Kapsam'),branches.group,services.group);

      const preview = node('section',undefined,'campaign-preview');
      const samples = select('previewOffering',[]);
      const sampleField = label('Örnek şube ve hizmet',samples);
      const sampleStatus = node('p',undefined,'campaign-sample');
      sampleStatus.setAttribute('role','status');
      preview.append(node('h3','Fiyat önizlemesi'),sampleField,sampleStatus);
      form.append(basics,timing,targets,preview);

      function currentOffers() {
        return eligibleOffers(overview,branches.values(),services.values(),kind.value);
      }

      function previewAmount() {
        const offer = currentOffers().find(row=>String(row.id)===samples.value);
        if (!offer) {
          sampleStatus.textContent = 'Bu kapsamda uygun sabit fiyatlı hizmet yok. Hizmetler bölümünden sabit fiyat tanımlayın.';
          return;
        }
        if (!value.validity.valid || !value.value) {
          sampleStatus.textContent = 'Örnek tutarı görmek için indirim değerini girin.';
          return;
        }
        const original = Math.round(Number(offer.price)*100);
        const inputCents = Math.round(Number(value.value)*100);
        const reduction = kind.value==='amount' ? inputCents : Number((BigInt(original)*BigInt(inputCents)+5000n)/10000n);
        const final = Math.max(0, original - reduction);
        sampleStatus.replaceChildren(node('s',money(original/100,offer.currency)),
          node('span',' → '),node('strong',money(final/100,offer.currency)));
      }

      function refreshSamples() {
        const previous = samples.value;
        value.max = kind.value==='percent' ? '100' : '9999999999.99';
        const available = currentOffers();
        samples.replaceChildren(...available.map(offer=>Object.assign(node('option',offer.name),{value:String(offer.id)})));
        if (available.some(offer=>String(offer.id)===previous)) samples.value = previous;
        sampleField.hidden = !available.length;
        previewAmount();
      }

      kind.onchange = targets.onchange = refreshSamples;
      value.oninput = previewAmount;
      samples.onchange = previewAmount;
      refreshSamples();
      openEditor(campaign?'Kampanyayı düzenle':'Yeni kampanya',[form],async()=>{
        if (startsAt.value>=endsAt.value) throw new Error('Bitiş, başlangıçtan sonra olmalıdır.');
        if ((startTime.value || endTime.value) && (!startTime.value || !endTime.value || startTime.value>=endTime.value)) {
          throw new Error('Günlük başlangıç ve bitiş saatlerini sırasıyla girin.');
        }
        const state = campaign?.state || 'draft';
        if (state==='published' && !currentOffers().length) throw new Error('Yayınlanan kampanyanın kapsamında sabit fiyatlı hizmet bulunmalıdır.');
        const body = campaignInput({
          id:campaign?.id,revision:campaign?.revision,title:title.value.trim(),description:description.value.trim(),kind:kind.value,value:value.value,
          startsLocal:startsAt.value,endsLocal:endsAt.value,basis:basis.value,weekdays:days.values().map(Number),
          startTime:startTime.value,endTime:endTime.value,branchIds:branches.values(),serviceIds:services.values(),state
        });
        try {
          return await request(endpoint,{method:'PUT',body});
        } catch (error) {
          if (marker===generation && campaignChanged(error)) {
            form.closest('dialog')?.close();
            await reloadAfterConflict(error);
          }
          throw error;
        }
      },{label:campaign?'Değişiklikleri kaydet':'Taslağı kaydet',onSaved:result=>{
        if (marker!==generation) return;
        data = result;
        render();
        status.textContent = campaign?'Kampanya güncellendi.':'Kampanya taslağı oluşturuldu.';
        heading.focus({preventScroll:true});
      }});
      title.focus();
    }

    add.onclick = () => open();
    return {load,clear};
  }

  globalThis.halletOwnerCampaigns = {mount};
})();
