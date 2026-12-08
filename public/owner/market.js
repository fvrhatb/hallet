'use strict';

(() => {
  const numbers=new Intl.NumberFormat('tr-TR');
  const dates=new Intl.DateTimeFormat('tr-TR',{dateStyle:'medium',timeStyle:'short',timeZone:'Europe/Istanbul'});
  const localDates=new Intl.DateTimeFormat('en-CA',{year:'numeric',month:'2-digit',day:'2-digit',
    hour:'2-digit',minute:'2-digit',hourCycle:'h23',timeZone:'Europe/Istanbul'});
  const categories=[['badge','Koleksiyon rozetleri'],['theme','İşletme kartı temaları'],['limited','Sınırlı koleksiyonlar']];
  const themeStyles=new Set(['ember','plum','forest']);
  const badgeStyles=new Set(['copper','amethyst','crown']);
  const statuses={active:'Etkin',scheduled:'Planlandı',expired:'Süresi doldu'};
  const dayMs=24*60*60*1000;
  const istanbulOffset=3*60*60*1000;
  const credits=value=>`${numbers.format(value)} kredi`;
  const durationLabel=duration=>duration==='week'?'7 gün':'1 takvim ayı';
  const reversion='Süre bitince işletme kartınız kalıcı rozet ve temanıza döner. Yenilemek için yeniden satın alın.';

  function node(tag,classes,text){
    const element=document.createElement(tag);
    if(classes)element.className=classes;
    if(text!==undefined)element.textContent=text;
    return element;
  }

  function button(text,handler,style='secondary'){
    const control=node('button',`button ${style}`,text);
    control.type='button';
    control.addEventListener('click',handler);
    return control;
  }

  function field(id,label,control){
    const wrapper=node('div','owner-market-field');
    const caption=node('label','',label);
    caption.htmlFor=id;
    control.id=id;
    wrapper.append(caption,control);
    return wrapper;
  }

  function option(value,label){
    const item=node('option','',label);
    item.value=String(value);
    return item;
  }

  function localInputTime(value){
    const parts=Object.fromEntries(localDates.formatToParts(value).map(({type,value})=>[type,value]));
    return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}`;
  }

  function plannedStart(input){
    if(!input.validity.valid)return null;
    const instant=new Date(`${input.value}+03:00`);
    return Number.isFinite(+instant)?instant:null;
  }

  function plannedEnd(start,duration){
    if(duration==='week')return new Date(+start+7*dayMs);
    // Istanbul uses UTC+03:00 throughout the modern booking window.
    const local=new Date(+start+istanbulOffset);
    const day=local.getUTCDate();
    local.setUTCDate(1);
    local.setUTCMonth(local.getUTCMonth()+1);
    const lastDay=new Date(Date.UTC(local.getUTCFullYear(),local.getUTCMonth()+1,0)).getUTCDate();
    local.setUTCDate(Math.min(day,lastDay));
    return new Date(+local-istanbulOffset);
  }

  function badge(product){
    if(!badgeStyles.has(product?.badgeStyle))return null;
    const badge=node('span','market-collectible');
    badge.dataset.marketBadge=product.badgeStyle;
    const mark=node('span','market-collectible-mark');
    mark.setAttribute('aria-hidden','true');
    const copy=node('span','market-collectible-copy');
    copy.append(node('small','',product.temporary?'Süreli vitrin':'Koleksiyon'),node('strong','',product.name));
    badge.append(mark,copy);
    return badge;
  }

  function theme(element,product){
    if(themeStyles.has(product?.themeStyle))element.dataset.marketTheme=product.themeStyle;
  }

  function imagePath(value){
    return typeof value==='string'&&(/^\/api\/v1\/salons\/[a-z0-9-]+\/(?:cover|logo)\?v=[a-f0-9]{64}$/.test(value)||
      /^\/booking\/(?:[a-z0-9_-]+\/)*[a-z0-9_-]+\.(?:jpg|jpeg|png|webp)$/i.test(value));
  }

  function businessPreview(business,badgeProduct,themeProduct){
    const preview=node('div','owner-market-preview');
    const card=node('div','owner-market-card-preview market-themed-card');
    theme(card,themeProduct);
    const hasCover=business.cardMode==='cover'&&imagePath(business.coverImage);
    const isLogo=business.imageKind==='logo'||business.imageKind==='uploaded-logo'||business.image?.includes('/logo?');
    const image=hasCover?business.coverImage:business.image;
    if(imagePath(image)){
      const picture=node('img',isLogo&&!hasCover?'owner-market-card-logo':'owner-market-card-image');
      picture.src=image;
      picture.alt='';
      card.append(picture);
    }
    const content=node('div','owner-market-card-copy');
    content.append(node('strong','',business.name));
    if(business.address)content.append(node('small','',business.address));
    card.append(content);
    preview.append(card);
    if(badgeStyles.has(badgeProduct?.badgeStyle)){
      const awards=node('div','owner-market-preview-awards');
      const icon=node('span','market-collectible owner-market-preview-medal');
      icon.dataset.marketBadge=badgeProduct.badgeStyle;
      icon.setAttribute('role','img');
      icon.setAttribute('aria-label',badgeProduct.name);
      icon.append(node('span','market-collectible-mark'));
      awards.append(node('span','','Rozetler'),icon);
      preview.append(awards);
    }
    return preview;
  }

  function renderArt(product){
    const art=node('div','owner-market-art market-themed-card');
    theme(art,product);
    const collectible=badge(product);
    if(collectible)art.append(collectible);
    else {
      const sample=node('div','owner-market-art-card');
      sample.append(node('i'),node('i'),node('i'));
      art.append(sample);
    }
    art.setAttribute('aria-hidden','true');
    return art;
  }

  function dateLine(label,value,classes=''){
    const date=new Date(value);
    if(!value||!Number.isFinite(+date))return null;
    const line=node('p',classes,`${label} `);
    const time=node('time','',dates.format(date));
    time.dateTime=date.toISOString();
    line.append(time);
    return line;
  }

  function mount(section,{request}){
    const get=name=>section.querySelector(`#market-${name}`);
    const body=get('body'), dialog=get('preview'), purchase=get('preview-buy');
    const previewOptions=node('div','owner-market-options');
    const previewCard=get('preview-card'), previewLoading=get('preview-loading'), previewStatus=get('preview-status');
    previewStatus.before(previewOptions);
    const retryRequests=new Map();
    let current,controller,selected,returnFocus,rentalClock;

    function message(text='',error=false,id='feedback'){
      const target=get(id);
      target.hidden=!text;
      target.classList.toggle('is-error',error);
      target.textContent=text;
    }

    function owned(productId){
      return current.inventory.find(item=>String(item.productId)===String(productId));
    }

    function itemForSlot(slot){
      return owned(current.equipped[`${slot}Id`]);
    }

    function preview(item,trigger,editingLook=false){
      if(controller)return;
      selected={item,editingLook};
      returnFocus=trigger;
      get('preview-title').textContent=item.name;
      get('preview-description').textContent=item.description;
      previewOptions.replaceChildren();
      const looks=editingLook?item.looks:item.rental?.looks;
      if(looks)renderLookOptions(looks);
      if(!editingLook&&item.rental?.scheduled){
        renderStartOptions();
        previewOptions.append(node('p','owner-market-rental-note','Aynı tarih aralığında tek bir süreli görünüm kullanılabilir.'));
      }
      if(looks)previewOptions.append(node('p','owner-market-rental-note',reversion));
      else if(current.rentals?.some(rental=>rental.status==='active')){
        previewOptions.append(node('p','owner-market-rental-note','Kalıcı seçimleriniz etkin süreli görünüm bittiğinde işletme kartınızda görünür.'));
      }
      updatePreviewCard();
      updateCheckout();
      message('',false,'preview-error');
      dialog.showModal();
    }

    function renderLookOptions(looks){
      const look=node('select');
      look.append(...looks.map(({name},index)=>option(index,name)));
      look.value=String(selected.editingLook?selected.item.lookIndex:0);
      look.addEventListener('change',()=>{
        updatePreviewCard();
        updateCheckout();
        message('',false,'preview-error');
      });
      selected.look=look;
      previewOptions.append(field('market-rental-look','Görünüm',look));
    }

    function renderStartOptions(){
      const mode=node('select');
      mode.append(option('now','Şimdi başlat'),option('schedule','Tarih ve saat seç'));
      const start=node('input');
      start.type='datetime-local';
      start.required=true;
      start.min=localInputTime(Date.now()+60*1000);
      start.max=localInputTime(Date.now()+180*dayMs);
      start.setAttribute('aria-describedby','market-rental-zone');
      const startField=field('market-rental-start','Başlangıç tarihi ve saati',start);
      const note=node('small','owner-market-rental-note','İstanbul saati (UTC+3) · En fazla 180 gün sonrası');
      note.id='market-rental-zone';
      startField.append(note);
      startField.hidden=true;
      mode.addEventListener('change',()=>{
        startField.hidden=mode.value!=='schedule';
        updateCheckout();
        message('',false,'preview-error');
      });
      start.addEventListener('input',()=>{
        updateCheckout();
        message('',false,'preview-error');
      });
      selected.mode=mode;
      selected.start=start;
      previewOptions.append(field('market-rental-start-mode','Başlangıç',mode),startField);
    }

    function updatePreviewCard(){
      const {item,editingLook,look}=selected;
      const appearance=look?(editingLook?item.looks:item.rental.looks)[Number(look.value)]:owned(item.id)||item;
      const badgeProduct=look?{...appearance,name:item.name,temporary:true}:appearance.badgeStyle?appearance:itemForSlot('badge');
      const themeProduct=appearance.themeStyle?appearance:itemForSlot('theme');
      previewCard.replaceChildren(businessPreview(current.business,badgeProduct,themeProduct));
    }

    function updateCheckout(){
      if(!selected||!previewLoading.hidden)return;
      const {item,editingLook,look,mode,start,blocked}=selected;
      if(editingLook){
        previewStatus.textContent=`${statuses[item.status]} · ${dates.format(new Date(item.startsAt))} – ${dates.format(new Date(item.endsAt))} (İstanbul)`;
        purchase.hidden=item.looks.length===1;
        purchase.disabled=Boolean(controller||blocked)||item.status==='expired'||Number(look.value)===item.lookIndex;
        purchase.textContent='Görünümü kaydet';
        return;
      }
      const inventoryItem=!item.rental&&owned(item.id);
      const hasCredits=current.balance>=item.price;
      const balance=hasCredits?`Satın aldıktan sonra bakiyeniz ${credits(current.balance-item.price)} olur.`
        : `Satın almak için ${credits(item.price-current.balance)} daha gerekiyor.`;
      const scheduled=mode?.value==='schedule';
      const startDate=item.rental?(scheduled?plannedStart(start):new Date()):null;
      const period=item.rental?`Süre ${durationLabel(item.rental.duration)}.`:'';
      const expiry=startDate?` ${scheduled?'Bitiş':'Tahmini bitiş'} ${dates.format(plannedEnd(startDate,item.rental.duration))} (İstanbul).`:'';
      previewStatus.textContent=inventoryItem?'Bu ürün envanterinizde.':!item.available?'Bu ürünün satışı kapalı.'
        : [period+expiry,balance].filter(Boolean).join(' ');
      purchase.hidden=Boolean(inventoryItem)||!item.available;
      purchase.disabled=Boolean(controller||blocked)||!hasCredits;
      const action=item.rental?(scheduled?'planla':'süreli al'):'satın al';
      purchase.textContent=`${credits(item.price)} ile ${action}`;
    }

    function renderProduct(product){
      const item=node('li','owner-market-product');
      const copy=node('div','owner-market-product-copy');
      copy.append(node('h5','',product.name),node('p','',product.description));
      if(product.rental)copy.append(node('p','owner-market-duration',
        product.rental.scheduled?`${durationLabel(product.rental.duration)} · Planlanabilir`:durationLabel(product.rental.duration)));
      if(product.kind==='limited'){
        const end=dateLine('Satış bitişi',product.endsAt,'owner-market-deadline');
        if(end)copy.append(end);
      }
      const foot=node('div','owner-market-product-footer');
      const inventoryItem=!product.rental&&owned(product.id);
      const trigger=button('Önizle',()=>preview(product,trigger));
      trigger.setAttribute('aria-label',`${product.name} önizle`);
      foot.append(node('strong','',inventoryItem?'Envanterde':credits(product.price)),trigger);
      const art=product.rental?{...product.rental.looks[0],name:product.name,temporary:true}:product;
      item.append(renderArt(art),copy,foot);
      return item;
    }

    function renderInventoryItem(item){
      const row=node('li','owner-market-inventory-row'), info=node('div','owner-market-inventory-name');
      info.append(node('strong','',item.name),node('small','',categories.find(([kind])=>kind===item.kind)?.[1]??''));
      const controls=node('div','owner-market-inventory-controls');
      for(const [slot,label,object,style] of [['badge','Rozet','Rozeti',item.badgeStyle],['theme','Tema','Temayı',item.themeStyle]]){
        if(!style)continue;
        const active=String(current.equipped[`${slot}Id`])===String(item.productId);
        const control=button(active?`${object} kaldır`:`${object} etkinleştir`,()=>{
          void run('owner/market/equip',{method:'PUT',body:{slot,productId:active?null:String(item.productId)}},
            {focusInventory:true,success:active?`${label} kaldırıldı.`:`${label} etkinleştirildi.`});
        });
        control.setAttribute('aria-label',`${item.name} · ${control.textContent}`);
        if(active)controls.append(node('small','owner-market-active',`${label}: etkin`));
        controls.append(control);
      }
      row.append(info,controls);
      return row;
    }

    function renderRental(item){
      const row=node('li','owner-market-inventory-row owner-market-rental-row');
      const info=node('div','owner-market-inventory-name');
      const heading=node('div','owner-market-rental-name');
      const state=node('small','owner-market-rental-state',statuses[item.status]);
      state.dataset.status=item.status;
      heading.append(node('strong','',item.name),state);
      info.append(heading);
      const look=item.looks[item.lookIndex];
      if(look)info.append(node('small','',`Görünüm · ${look.name}`));
      const timeRange=node('div','owner-market-rental-dates');
      for(const [label,value] of [['Başlangıç',item.startsAt],['Bitiş',item.endsAt]]){
        const line=dateLine(label,value);
        if(line)timeRange.append(line);
      }
      info.append(timeRange);
      const controls=node('div','owner-market-inventory-controls');
      if(item.status!=='expired'){
        const edit=button(item.looks.length>1?'Görünümü değiştir':'Önizle',()=>preview(item,edit,true));
        edit.setAttribute('aria-label',`${item.name} ${item.looks.length>1?'görünümünü değiştir':'önizle'}`);
        controls.append(edit);
      }else{
        const product=current.products.find(product=>String(product.id)===String(item.productId)&&product.rental&&product.available);
        if(product){
          const renew=button('Yeniden süreli al',()=>preview(product,renew));
          renew.setAttribute('aria-label',`${item.name} yeniden süreli al`);
          controls.append(renew);
        }else controls.append(node('small','owner-market-rental-note','Şu anda katalogda yok'));
      }
      row.append(info,controls);
      return row;
    }

    function renderRentals(){
      const rentals=node('section','owner-market-inventory');
      rentals.id='market-rentals';
      rentals.setAttribute('aria-labelledby','market-rentals-title');
      const heading=node('h3','','Süreli görünümlerim');
      heading.id='market-rentals-title';
      heading.tabIndex=-1;
      rentals.append(heading);
      if(!current.rentals?.length){
        rentals.append(node('p','owner-market-empty','Satın aldığınız süreli görünümler burada görünür.'));
        return rentals;
      }
      const hint=node('p','owner-market-rental-note',`Tarihler İstanbul saatine göre gösterilir. ${reversion}`);
      const list=node('ul','owner-market-inventory-list');
      list.append(...current.rentals.map(renderRental));
      rentals.append(hint,list);
      return rentals;
    }

    function startRentalClock(){
      rentalClock?.stop();
      rentalClock=globalThis.halletMarketRentalClock.watch(current.rentals??[],current.serverNow,()=>{
        const before=get('rentals');
        const focused=before?.contains(document.activeElement);
        before?.replaceWith(renderRentals());
        if(dialog.open)updateCheckout();
        else if(focused)get('rentals-title').focus({preventScroll:true});
      });
    }

    function render(){
      get('wallet').hidden=false;
      get('balance').textContent=credits(current.balance);
      const refresh=button('Yenile',()=>void run(undefined,undefined,{focusBody:true}));
      refresh.id='market-refresh';
      const toolbar=node('header','owner-market-toolbar');
      toolbar.append(node('h3','','Katalog'),refresh);
      const catalog=node('div','owner-market-catalog');
      for(const [kind,label] of [['rental','Süreli görünümler'],...categories]){
        const products=current.products.filter(product=>product.rental?kind==='rental':product.kind===kind);
        if(!products.length)continue;
        const group=node('section',kind==='rental'?'owner-market-group owner-market-rental-group':'owner-market-group');
        const heading=node('h4','',label);
        heading.id=`market-group-${kind}`;
        group.setAttribute('aria-labelledby',heading.id);
        const list=node('ul','owner-market-products');
        list.append(...products.map(renderProduct));
        group.append(heading,list);
        catalog.append(group);
      }
      if(!catalog.childElementCount)catalog.append(node('p','owner-market-empty','Şu anda satışta ürün yok.'));
      const inventory=node('section','owner-market-inventory');
      inventory.setAttribute('aria-labelledby','market-inventory-title');
      const heading=node('h3','','Envanterim');
      heading.id='market-inventory-title';
      heading.tabIndex=-1;
      inventory.append(heading);
      if(current.inventory.length){
        const list=node('ul','owner-market-inventory-list');
        list.append(...current.inventory.map(renderInventoryItem));
        inventory.append(list);
      }else inventory.append(node('p','owner-market-empty','Satın aldığınız ürünler burada görünür.'));
      const gift=Number(current.welcomeCredits)>0?[
        node('p','notice success',`Çok Şubeli paket hediyesi olarak bakiyenize ${credits(current.welcomeCredits)} eklendi.`)
      ]:[];
      body.replaceChildren(...gift,toolbar,catalog,renderRentals(),inventory);
    }

    function renderCatalogLoading(){
      const toolbar=node('header','owner-market-toolbar');
      toolbar.append(node('h3','','Katalog'));
      const catalog=node('div','owner-market-catalog owner-market-loading loading-sheen');
      catalog.setAttribute('aria-hidden','true');
      for(let index=0;index<3;index++){
        const card=node('div','owner-market-product');
        const copy=node('div','owner-market-product-copy');
        const foot=node('div','owner-market-product-footer');
        copy.append(node('span','booking-sheen'),node('span','booking-sheen'));
        foot.append(node('span','booking-sheen'),node('span','booking-sheen'));
        card.append(node('div','owner-market-art'),copy,foot);
        catalog.append(card);
      }
      body.replaceChildren(toolbar,catalog);
    }

    function busy(active){
      body.setAttribute('aria-busy',String(active));
      get('loading-status').textContent=active&&!current?'Market ürünleri yükleniyor.':'';
      get('preview-close').disabled=active;
      for(const control of previewOptions.querySelectorAll('input,select'))control.disabled=active;
      for(const control of body.querySelectorAll('button'))control.disabled=active;
    }

    function setPreviewLoading(action){
      const pending=Boolean(action);
      if(pending)previewLoading.style.minBlockSize=previewCard.getBoundingClientRect().height+'px';
      previewCard.hidden=pending;
      previewLoading.hidden=!pending;
      if(pending){
        previewStatus.textContent=action==='purchase'?'Ürün satın alınıyor…':'Süreli görünüm kaydediliyor…';
        previewStatus.focus({preventScroll:true});
      }
    }

    async function run(path='owner/market/welcome',options={method:'POST',body:{}},
      {dialogAction='',success='',focusInventory=false,focusBody=false,retryKey}={}){
      if(controller)return;
      const active=controller=new AbortController();
      const showPreviewLoading=dialogAction==='purchase'||dialogAction==='rental';
      let dialogFailed=false;
      if(!current)renderCatalogLoading();
      message('',false,dialogAction?'preview-error':'feedback');
      busy(true);
      purchase.disabled=true;
      if(showPreviewLoading)setPreviewLoading(dialogAction);
      else if(dialogAction)previewStatus.textContent='İşlem sürüyor…';
      try{
        const loaded=await request(path,{...options,signal:active.signal});
        if(active.signal.aborted)return;
        current=loaded;
        if(retryKey)retryRequests.delete(retryKey);
        if(dialogAction){
          returnFocus=null;
          dialog.close();
        }
        render();
        startRentalClock();
        message(success);
        if(dialogAction==='rental'||dialogAction==='look')get('rentals-title').focus();
        else if(focusInventory||dialogAction==='purchase')get('inventory-title').focus();
        else if(focusBody)get('refresh').focus();
      }catch(error){
        if(active.signal.aborted)return;
        const text=error.message||'İşlem tamamlanamadı. Yeniden deneyin.';
        if(!current){
          const empty=node('div','owner-market-empty');
          const alert=node('p','',text);
          alert.setAttribute('role','alert');
          const retry=button('Yeniden dene',()=>void run(undefined,undefined,{focusBody:true}));
          empty.append(alert,retry);
          body.replaceChildren(empty);
          if(focusBody)retry.focus();
        }else if(dialogAction){
          dialogFailed=true;
          selected.blocked=error.status===409&&(dialogAction==='purchase'||
            (dialogAction==='rental'&&/ürün değişti|fiyat|satış|kredin yetersiz/i.test(text))||
            (dialogAction==='look'&&/süresi doldu/i.test(text)));
          message(selected.blocked?`${text} Kataloğu yenileyip tekrar önizleyin.`:text,true,'preview-error');
        }else message(text,true);
      }finally{
        if(active===controller){
          controller=null;
          if(showPreviewLoading)setPreviewLoading();
          busy(false);
          if(dialog.open){
            updateCheckout();
            if(dialogFailed)(purchase.disabled?get('preview-close'):purchase).focus();
          }
        }
      }
    }

    purchase.addEventListener('click',()=>{
      if(!selected||controller||purchase.disabled)return;
      const {item,editingLook,look,mode,start}=selected;
      if(editingLook){
        void run('owner/market/rentals/look',{method:'PUT',body:{rentalId:String(item.id),lookIndex:Number(look.value)}},
          {dialogAction:'look',success:`${item.name} görünümü kaydedildi.`});
        return;
      }
      const checkout={productId:String(item.id),expectedPrice:item.price,expectedRevision:item.revision};
      if(item.rental){
        const scheduled=mode?.value==='schedule';
        if(scheduled&&!start.reportValidity())return;
        const startDate=scheduled?plannedStart(start):null;
        if(scheduled&&!startDate){
          message('Geçerli bir başlangıç tarihi ve saati seçin.',true,'preview-error');
          start.focus();
          return;
        }
        const body={...checkout,startsAt:startDate?.toISOString()??null,lookIndex:Number(look.value)};
        const retryKey=JSON.stringify(body);
        if(!retryRequests.has(retryKey))retryRequests.set(retryKey,crypto.randomUUID());
        void run('owner/market/rentals',{method:'POST',body:{...body,requestId:retryRequests.get(retryKey)}},
          {dialogAction:'rental',retryKey,success:`${item.name} ${scheduled?'planlandı':'etkinleştirildi'}.`});
        return;
      }
      void run('owner/market/purchase',{method:'POST',body:checkout},
        {dialogAction:'purchase',success:`${item.name} envanterinize eklendi.`});
    });
    get('preview-close').addEventListener('click',()=>dialog.close());
    dialog.addEventListener('keydown',event=>{if(controller&&event.key==='Escape')event.preventDefault();});
    dialog.addEventListener('cancel',event=>{if(controller)event.preventDefault();});
    dialog.addEventListener('close',()=>{
      if(returnFocus && !returnFocus.isConnected)returnFocus=get('rentals-title');
      selected=null;
      returnFocus?.focus();
      returnFocus=null;
      previewCard.replaceChildren();
      previewOptions.replaceChildren();
    });

    function clear(){
      rentalClock?.stop();
      rentalClock=null;
      controller?.abort();
      controller=null;
      current=selected=returnFocus=null;
      retryRequests.clear();
      if(dialog.open)dialog.close();
      body.replaceChildren();
      setPreviewLoading();
      busy(false);
      get('wallet').hidden=true;
      get('balance').textContent='';
      get('preview-title').textContent='';
      get('preview-description').textContent='';
      get('preview-status').textContent='';
      previewCard.replaceChildren();
      previewOptions.replaceChildren();
      message();
      message('',false,'preview-error');
    }

    return {load:()=>run(),clear};
  }

  window.halletOwnerMarket={mount};
})();
