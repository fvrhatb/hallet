'use strict';

(() => {
  const methods={cash:'Nakit',card:'Kart',transfer:'Havale / EFT',other:'Diğer'};
  const categories={supplies:'Malzeme',rent:'Kira',payroll:'Personel',utilities:'Faturalar',marketing:'Pazarlama',other:'Diğer'};
  const kinds={payment:'Tahsilat',refund:'İade',expense:'Gider'};
  const bookingStatuses={pending:'Bekliyor',confirmed:'Onaylı',cancelled:'İptal edildi',completed:'Tamamlandı',no_show:'Gelmedi'};
  const dateFormat=new Intl.DateTimeFormat('tr-TR',{dateStyle:'medium',timeZone:'UTC'});
  const shortDate=value=>dateFormat.format(new Date(value+'T00:00:00Z'));
  const money=(amount,currency)=>new Intl.NumberFormat('tr-TR',{style:'currency',currency,
    minimumFractionDigits:2,maximumFractionDigits:2}).format(amount);

  globalThis.createOwnerCash=({api,el,action,field,control,option,openEditor,showState,localDay,
      getOverview,getBranches,canCollect,byId,onAgendaSaved,showCashView})=>{
    let listRequest, appointmentRequest, pickerRequest, ledgerVersion=0, state;
    const status=byId('cash-status'), target=byId('cash-body'), more=byId('cash-more');
    const dateFilter=byId('cash-date'), period=byId('cash-period'), branchFilter=byId('cash-branch');
    const pickerButton=byId('cash-appointments'), editor=byId('editor');

    function stop(){
      listRequest?.abort();
      appointmentRequest?.abort();
      pickerRequest?.abort();
      ledgerVersion++;
    }

    async function load(reset=true){
      const overview=getOverview();
      if(!overview)return;
      listRequest?.abort();
      pickerButton.hidden=getBranches().length===0;
      if(reset){
        ledgerVersion++;state=null;
        more.hidden=true;
        showState(target,'Kasa hareketleri yükleniyor…');
      }
      if(overview.access?.full===false && !getBranches().some(branch=>String(branch.id)===branchFilter.value)){
        showState(target,'Kasa erişimi olan bir şube seçin.');
        return;
      }
      if(!dateFilter.validity.valid){
        showState(target,'Geçerli bir kasa tarihi seçin.',()=>dateFilter.focus());
        return;
      }
      const request=listRequest=new AbortController();
      const version=ledgerVersion;
      const params=new URLSearchParams({period:period.value});
      if(dateFilter.value)params.set('date',dateFilter.value);
      if(branchFilter.value)params.set('branchId',branchFilter.value);
      if(!reset && state?.before)params.set('before',state.before);
      more.disabled=true;
      try{
        const data=await api('owner/cash?'+params,{signal:request.signal});
        if(request.signal.aborted || version!==ledgerVersion)return;
        dateFilter.value=data.anchor;
        const first=shortDate(data.first), last=shortDate(data.last);
        state={entries:[...(reset?[]:state.entries),...data.entries],before:data.before};
        const empty=pickerButton.hidden?'Seçili dönemde kasa kaydı yok. Gider ekleyebilirsiniz.'
          :'Seçili dönemde kasa kaydı yok. Gider veya randevu tahsilatı ekleyebilirsiniz.';
        target.replaceChildren(el('p',first===last?first:first+' – '+last,'cash-period-label'),entriesList(state.entries,voidEntry,empty));
        more.hidden=!data.before;
        const displayedPeriod=target.querySelector('.cash-period-label');
        displayedPeriod.tabIndex=-1;
        if(!reset){
          status.textContent=data.entries.length+' hareket daha gösteriliyor.';
          if(more.hidden)displayedPeriod.focus();
        }
      }catch(error){
        if(request.signal.aborted || version!==ledgerVersion)return;
        if(reset)showState(target,error.message,()=>load());
        else status.textContent=error.message+' Daha fazla göster düğmesiyle tekrar deneyin.';
      }finally{
        if(listRequest===request)more.disabled=false;
      }
    }

    function entriesList(entries,onVoid,empty){
      if(!entries.length)return el('p',empty,'cash-empty');
      const list=el('ul',undefined,'cash-entries');
      for(const entry of entries){
        const {kind,category,method,amount,currency,date,branchName,serviceName,note,voidReason,appointmentId,customerName}=entry;
        const title=[kinds[kind],category&&categories[category],serviceName].filter(Boolean).join(' · ');
        const meta=[shortDate(date),branchName||'İşletme geneli',methods[method],customerName,
          appointmentId&&'Randevu #'+appointmentId].filter(Boolean).join(' · ');
        const row=el('li',undefined,'cash-row '+(voidReason?'cash-voided':''));
        const name=el('div',undefined,'cash-row-name');
        name.append(el('strong',title),el('p',meta,'muted'));
        if(note)name.append(el('p',note));
        if(voidReason)name.append(el('p','Kayıt iptal edildi · '+voidReason,'cash-void-reason'));
        const value=el('div',undefined,'cash-row-value');
        value.append(el('strong',money(kind==='payment'?amount:'-'+amount,currency),
          'cash-amount '+(kind==='payment'?'cash-in':'cash-out')));
        if(!voidReason){
          const button=action('Kaydı iptal et',()=>onVoid(entry));
          button.setAttribute('aria-label',[title,customerName,appointmentId&&'randevu '+appointmentId,money(amount,currency),'kaydını iptal et'].filter(Boolean).join(' '));
          value.append(button);
        }
        row.append(name,value);list.append(row);
      }
      return list;
    }

    function select(entries,initial){
      const input=el('select');
      for(const [key,label] of entries)input.append(option(key,label));
      if(initial!==undefined)input.value=initial;
      return input;
    }

    function entryFields(zone){
      const date=control('date',localDay(new Date(),zone),'date');
      date.min='1001-01-01';date.max=date.value;date.required=true;
      const method=select(Object.entries(methods));
      const amount=control('amount');
      amount.inputMode='decimal';amount.placeholder='Örn. 750,50';amount.required=true;amount.maxLength=13;
      const note=el('textarea');
      note.rows=2;note.maxLength=240;note.placeholder='Örn. İşlemle ilgili kısa açıklama';
      return {date,method,amount,note,nodes:[field('İşlem tarihi',date),field('Ödeme yöntemi',method),
        field('Tutar',amount),field('Açıklama (isteğe bağlı)',note)],
        read:()=>({date:date.value,method:method.value,amount:amount.value,note:note.value})};
    }

    function saveEntry(read){
      // Keep one key per form, including a retry after a lost response.
      const key=window.crypto.randomUUID();
      return ()=>api('owner/cash',{method:'POST',body:{...read(),key}});
    }

    function expenseForm(){
      const overview=getOverview();
      if(!overview)return;
      const scoped=overview.access?.full===false;
      const branches=getBranches();
      if(scoped && !branches.length)return;
      const branch=select([...(scoped?[]:[['','İşletme geneli']]),...branches.map(b=>[b.id,b.name])]);
      branch.required=scoped;
      if([...branch.options].some(option=>option.value===branchFilter.value))branch.value=branchFilter.value;
      const zone=()=>branches.find(b=>String(b.id)===branch.value)?.timeZone||overview.timeZone||'Europe/Istanbul';
      const entry=entryFields(zone());
      const service=select([['','Ortak gider'],...overview.services.map(s=>[s.id,s.name])]);
      const category=select(Object.entries(categories));
      const currency=select([['TRY','Türk lirası (TRY)'],['EUR','Avro (EUR)'],['USD','ABD doları (USD)'],['GBP','Sterlin (GBP)']]);
      branch.onchange=()=>{
        const usedDefault=entry.date.value===entry.date.max;
        entry.date.max=localDay(new Date(),zone());
        if(usedDefault)entry.date.value=entry.date.max;
        populateServices();
      };
      function populateServices(){
        const selected=service.value;
        const listed=branch.value?overview.services.filter(s=>s.offers.some(o=>String(o.branchId)===branch.value)):overview.services;
        service.replaceChildren(option('','Ortak gider'),...listed.map(s=>option(s.id,s.name)));
        if([...service.options].some(o=>o.value===selected))service.value=selected;
      }
      populateServices();
      const form=el('div',undefined,'cash-form-grid');
      form.append(field('Gider kategorisi',category),field('Şube',branch),field('Hizmet',service),field('Para birimi',currency),...entry.nodes);
      const save=saveEntry(()=>({kind:'expense',branchId:branch.value||undefined,serviceId:service.value||undefined,
        category:category.value,currency:currency.value,...entry.read()}));
      openEditor('Gider ekle',[form],save,{label:'Gideri kaydet',onSaved:async result=>{
        dateFilter.value=result.date;
        branchFilter.value=branch.value;
        await load();
        status.textContent='Gider kaydedildi.';
      }});
    }

    function voidEntry(entry,onSaved=async()=>{
      await load();
      status.textContent='Kayıt iptal edildi. Geçmişte görünmeye devam ediyor.';
    }){
      const reason=control('reason');
      reason.required=true;reason.maxLength=240;reason.placeholder='Örn. Yanlış tutar girildi';
      openEditor('Kasa kaydını iptal et',[
        el('p',money(entry.amount,entry.currency)+' tutarındaki '+kinds[entry.kind].toLocaleLowerCase('tr')+
          ' kaydı rapor toplamlarından çıkarılacak. İşlem geçmişinde iptal nedeni görünecek.'),
        el('p',[shortDate(entry.date),entry.branchName||'İşletme geneli',entry.serviceName,entry.customerName,
          entry.appointmentId?'Randevu #'+entry.appointmentId:'Kayıt #'+entry.id].filter(Boolean).join(' · '),'muted'),
        field('İptal nedeni',reason)
      ],()=>api('owner/cash/void',{method:'POST',body:{entryId:String(entry.id),reason:reason.value}}),
      {label:'Kaydı iptal et',danger:true,onSaved});
    }

    function showAppointmentPicker(){
      const overview=getOverview();
      if(!overview)return;
      const branches=getBranches();
      if(!branches.length)return;
      const initialBranch=branchFilter.value || (branches.length===1?String(branches[0].id):'');
      const branch=select([['','Şube seçin'],...branches.map(row=>[row.id,row.name])],initialBranch);
      const zone=()=>branches.find(row=>String(row.id)===branch.value)?.timeZone || overview.timeZone || 'Europe/Istanbul';
      const date=control('cash-appointment-date',dateFilter.value || localDay(new Date(),zone()),'date');
      date.min=dateFilter.min;date.max=dateFilter.max;date.required=true;
      const filters=el('div',undefined,'cash-picker-filters');
      filters.append(field('Şube',branch),field('Randevu tarihi',date));
      const content=el('div',undefined,'cash-picker-results');
      const loadingStatus=el('p',undefined,'sr-only');
      loadingStatus.setAttribute('role','status');
      openEditor('Randevu tahsilatı ve iadeler',[filters,loadingStatus,content],null,{hideSave:true});
      (branch.value?date:branch).focus();

      function clearLoading(message=''){
        content.removeAttribute('aria-busy');
        loadingStatus.textContent=message;
      }

      async function loadAppointments(){
        pickerRequest?.abort();
        const branchId=branch.value;
        if(!branchId){clearLoading();showState(content,'Randevuları görmek için şube seçin.');return;}
        if(!date.value || !date.validity.valid){clearLoading();showState(content,'Geçerli bir randevu tarihi seçin.');return;}
        const request=pickerRequest=new AbortController();
        const clock=new Intl.DateTimeFormat('tr-TR',{timeZone:zone(),hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
        const restoreFocus=content.contains(document.activeElement);
        const skeleton=el('ul',undefined,'record-list cash-picker-bookings cash-picker-skeleton loading-sheen');
        skeleton.setAttribute('aria-hidden','true');
        for(let index=0;index<3;index++){
          const row=el('li',undefined,'record'),details=el('div');
          details.append(el('span',undefined,'booking-sheen'),el('span',undefined,'booking-sheen'));
          row.append(details,el('span',undefined,'booking-sheen cash-picker-skeleton-action'));
          skeleton.append(row);
        }
        content.setAttribute('aria-busy','true');
        content.replaceChildren(skeleton);
        loadingStatus.textContent='Randevular yükleniyor.';
        let announcement='';
        try{
          const {appointments}=await api('owner/cash/appointments?'+new URLSearchParams({branchId,date:date.value}),
            {signal:request.signal});
          if(request.signal.aborted || !content.isConnected || !editor.open)return;
          if(!appointments.length){
            announcement='Seçili şube ve tarihte randevu yok.';
            content.replaceChildren(el('p',announcement,'cash-empty'));
            return;
          }
          const list=el('ul',undefined,'record-list cash-picker-bookings');
          for(const appointment of appointments){
            const customer=appointment.customerLabel || 'Müşteri';
            const at=clock.format(new Date(appointment.startUtc));
            const details=el('div');
            details.append(el('h3',customer),el('p',[at,appointment.serviceName,bookingStatuses[appointment.status]].filter(Boolean).join(' · ')));
            const choose=action('Seç',()=>showAppointment({...appointment,branchId,customerName:customer},{onSaved:async (message,result)=>{
              if(result?.date)dateFilter.value=result.date;
              branchFilter.value=branchId;
              await load();
              status.textContent=message;
              pickerButton.focus({preventScroll:true});
            }}));
            choose.setAttribute('aria-label',at+' '+customer+' randevusunu seç');
            const row=el('li',undefined,'record');row.append(details,choose);list.append(row);
          }
          content.replaceChildren(list);
          announcement=appointments.length+' randevu listelendi.';
        }catch(error){
          if(!request.signal.aborted && content.isConnected && editor.open)showState(content,error.message,loadAppointments);
        }finally{
          if(pickerRequest===request && !request.signal.aborted && content.isConnected && editor.open){
            clearLoading(announcement);
            if(restoreFocus && document.activeElement===document.body){
              (content.querySelector('button') || date).focus({preventScroll:true});
            }
          }
        }
      }
      branch.onchange=date.onchange=loadAppointments;
      void loadAppointments();
    }

    async function showAppointment(row,{collect=false,onSaved=onAgendaSaved}={}){
      if(!canCollect(row.branchId))return;
      pickerRequest?.abort();
      appointmentRequest?.abort();
      const request=appointmentRequest=new AbortController();
      const booking=el('div',undefined,'booking-editor-summary');
      if(collect)booking.append(el('strong','Randevu tamamlandı'));
      booking.append(el('p',[row.customerName,row.serviceName].filter(Boolean).join(' · ')));
      const content=el('div',undefined,'cash-appointment');
      const loadingStatus=el('p',undefined,'sr-only');
      loadingStatus.setAttribute('role','status');
      const skeleton=el('div',undefined,'cash-appointment-skeleton loading-sheen');
      skeleton.setAttribute('aria-hidden','true');
      const rows=el('div',undefined,'cash-entries');
      for(let index=0;index<2;index++){
        const movement=el('div',undefined,'cash-row'), name=el('div',undefined,'cash-row-name');
        name.append(el('span',undefined,'booking-sheen'),el('span',undefined,'booking-sheen'));
        movement.append(name,el('span',undefined,'booking-sheen cash-appointment-placeholder-amount'));
        rows.append(movement);
      }
      const actions=el('div',undefined,'appointment-actions');
      actions.append(el('span',undefined,'booking-sheen'),el('span',undefined,'booking-sheen'));
      skeleton.append(rows,actions);
      content.setAttribute('aria-busy','true');
      content.append(skeleton);
      openEditor('Randevu tahsilatı',[booking,loadingStatus,content],null,{hideSave:true,cancelLabel:collect?'Daha sonra gir':undefined});
      loadingStatus.textContent='Randevunun kasa hareketleri yükleniyor.';
      let announcement='', focusTarget;
      try{
        const result=await api('owner/cash/appointment?appointmentId='+encodeURIComponent(row.id),{signal:request.signal});
        if(request.signal.aborted || !content.isConnected || !byId('editor').open)return;
        if(collect && result.items.length){
          appointmentForm(row,result,'payment',{collect,onSaved});
          return;
        }
        if(!result.items.length){
          announcement='Randevuda tahsilat kaydı eklenebilecek bir hizmet bulunamadı.';
          content.replaceChildren(el('p',announcement,'cash-empty'));
          return;
        }
        const emptyLedger='Bu randevu için henüz tahsilat veya iade kaydı yok.';
        const ledger=entriesList(result.entries,entry=>voidEntry(entry,result=>onSaved('Kasa kaydı iptal edildi.',result)),emptyLedger);
        const controls=el('div',undefined,'appointment-actions');
        controls.append(action('Tahsilat ekle',()=>appointmentForm(row,result,'payment',{onSaved}),'primary'));
        if(result.entries.some(entry=>entry.kind==='payment'&&!entry.voidReason)){
          controls.append(action('İade kaydet',()=>appointmentForm(row,result,'refund',{onSaved})));
        }
        content.replaceChildren(ledger,controls);
        announcement=result.entries.length?'Randevunun kasa hareketleri yüklendi.':emptyLedger;
        focusTarget=controls.querySelector('button');
      }catch(error){
        if(!request.signal.aborted && content.isConnected && editor.open){
          showState(content,error.message,()=>showAppointment(row,{collect,onSaved}));
          if(document.activeElement===byId('cancel-editor'))focusTarget=content.querySelector('button');
        }
      }finally{
        if(appointmentRequest===request && !request.signal.aborted && content.isConnected && editor.open){
          content.removeAttribute('aria-busy');
          loadingStatus.textContent=announcement;
          focusTarget?.focus();
        }
      }
    }

    function appointmentForm(row,result,kind,{collect=false,onSaved}){
      const branch=getOverview().branches.find(b=>String(b.id)===String(result.branchId));
      const entry=entryFields(branch?.timeZone||getOverview().timeZone||'Europe/Istanbul');
      const hasPayment=item=>result.entries.some(e=>String(e.itemId)===String(item.id)&&e.kind==='payment'&&!e.voidReason);
      const choices=result.items.filter(item=>kind==='payment'||hasPayment(item));
      const item=select(choices.map(item=>[item.id,item.name+' ('+item.currency+')']),String(row.itemId));
      if(!item.value)item.selectedIndex=0;
      const form=el('div',undefined,'cash-form-grid');
      form.append(field('Randevu hizmeti',item),...entry.nodes);
      const content=[];
      if(collect){
        const summary=el('div',undefined,'booking-editor-summary');
        summary.append(el('strong','Randevu tamamlandı'),el('p',row.customerName||'Müşteri'));
        content.push(summary);
      }
      if(kind==='payment'){
        const hint=el('p',undefined,'muted');
        hint.id='cash-price-hint';
        entry.amount.setAttribute('aria-describedby',hint.id);
        const fillPrice=()=>{
          const selected=choices.find(choice=>String(choice.id)===item.value);
          const paid=selected && hasPayment(selected);
          const priced=selected?.price!=null && selected.priceMode!=='quote';
          const hasAmount=priced && Number(selected.price)>0;
          entry.amount.value=!paid && hasAmount?String(selected.price).replace('.',','):'';
          hint.textContent=paid?'Bu hizmet için tahsilat kaydı var. Yeni ödeme tutarını girin.'
            :hasAmount?(selected.priceMode==='from'?'Randevudaki başlangıç fiyatı hazır.':'Randevudaki hizmet fiyatı hazır.')
            :priced?'Randevu tutarı sıfır. Tahsilat gerekmiyor. Ödeme aldıysanız tutarını yazabilirsiniz.'
            :'Bu hizmet için fiyat belirlenmemiş. Aldığınız tutarı girin.';
        };
        item.onchange=fillPrice;
        fillPrice();
        content.push(hint);
      }
      const save=saveEntry(()=>({kind,appointmentId:String(row.id),itemId:item.value,...entry.read()}));
      const selected=choices.find(choice=>String(choice.id)===item.value);
      const free=selected?.price!=null && selected.priceMode==='fixed' && Number(selected.price)===0;
      openEditor(kind==='payment'?'Tahsilat ekle':'İade kaydet',[...content,form],save,
        {label:kind==='payment'?'Tahsilatı kaydet':'İadeyi kaydet',cancelLabel:collect?(free?'Kapat':'Daha sonra gir'):undefined,
          onSaved:result=>onSaved(kind==='payment'?'Tahsilat kaydedildi.':'İade kaydedildi.',result)});
      entry.amount.focus();
    }

    byId('add-expense').onclick=expenseForm;
    pickerButton.onclick=showAppointmentPicker;
    editor.addEventListener('close',()=>{
      if(!editor.open){pickerRequest?.abort();appointmentRequest?.abort();}
    });
    byId('cash-agenda').onclick=showCashView;
    more.onclick=()=>load(false);
    for(const filter of [dateFilter,period,branchFilter])filter.onchange=()=>{status.textContent='';void load();};
    return {load,stop,showAppointment,clear:()=>{
      stop();state=null;dateFilter.value='';branchFilter.replaceChildren();period.value='month';status.textContent='';more.hidden=true;
    }};
  };

  globalThis.halletCashMoney=money;
})();
