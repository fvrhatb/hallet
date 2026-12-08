'use strict';

(() => {
  const number=new Intl.NumberFormat('tr-TR');
  const day=new Intl.DateTimeFormat('tr-TR',{dateStyle:'long',timeZone:'UTC'});
  const statusNames={pending:'Bekliyor',confirmed:'Onaylı',completed:'Tamamlandı',cancelled:'İptal edildi',no_show:'Gelmedi'};
  const sourceNames={web:'Hallet randevu sayfası',phone:'Telefon',whatsapp:'WhatsApp',walk_in:'Doğrudan gelen'};
  const percent=(value,total)=>total?number.format(Math.round(value/total*100))+'%':'—';
  const count=value=>number.format(value);

  function node(tag,text,className) {
    const element=document.createElement(tag);
    if(text!==undefined)element.textContent=text;
    if(className)element.className=className;
    return element;
  }
  function card(title,className='') {
    const section=node('section',undefined,'report-card '+className);
    section.append(node('h3',title));
    return section;
  }
  function table(title,labels,rows) {
    const wrap=node('div',undefined,'report-table-wrap');
    wrap.tabIndex=0;
    wrap.setAttribute('role','region');
    wrap.setAttribute('aria-label',title);
    const grid=node('table',undefined,'report-table');
    const head=grid.createTHead().insertRow();
    for(const label of labels){
      const cell=node('th',label);
      cell.scope='col';
      head.append(cell);
    }
    const body=grid.createTBody();
    for(const row of rows){
      const tr=body.insertRow();
      for(const value of row)tr.insertCell().textContent=value;
    }
    wrap.append(grid);
    return wrap;
  }
  function metrics(data) {
    const {retention,scheduled}=data;
    const stats=node('dl',undefined,'report-metrics');
    for(const [label,value,detail,theme] of [
      ['Oluşturulan randevu',count(data.created),count(data.webCreated)+' tanesi Hallet randevu sayfasından',''],
      ['Online randevu alan müşteri',count(data.webCustomers),'Dönemde randevu oluşturan benzersiz müşteri',''],
      ['Tekrar gelen müşteri',count(retention.repeatCustomers),retention.customers
        ?percent(retention.repeatCustomers,retention.customers)+' tekrar oranı · '+count(retention.customers)+' ziyaret eden müşteri'
        :'Tamamlanmış müşteri ziyareti yok',''],
      ['Tamamlanan',count(scheduled.statuses.completed),'Seçili döneme planlanan randevular','complete'],
      ['İptal edilen',count(scheduled.statuses.cancelled),count(scheduled.cancelledCustomers)+' farklı müşteri','cancelled'],
      ['Gelmedi',count(scheduled.statuses.no_show),count(scheduled.noShowCustomers)+' farklı müşteri','missed']
    ]){
      const tile=node('div',undefined,'report-metric '+theme);
      const valueNode=node('dd',value);
      valueNode.append(node('small',detail));
      tile.append(node('dt',label),valueNode);
      stats.append(tile);
    }
    return stats;
  }
  function trend({series,created}) {
    const section=card('Oluşturulan randevular','report-trend');
    section.append(node('p','Randevunun oluşturulduğu tarihe göre.','muted'));
    if(!created){
      section.append(node('p','Bu dönemde oluşturulan randevu yok. Başka bir dönem veya şube seçebilirsiniz.','report-empty'));
      return section;
    }
    const legend=node('p',undefined,'report-legend');
    legend.append(node('span','Hallet üzerinden online','report-legend-web'),node('span','Diğer kanallar','report-legend-other'));
    const chart=node('div',undefined,'report-chart');
    chart.setAttribute('aria-hidden','true');
    const max=Math.max(1,...series.map(point=>point.total));
    for(const point of series){
      const column=node('div',undefined,'report-column');
      column.title=point.label+' · '+count(point.total)+' randevu · '+count(point.web)+' online';
      const baseline=node('div',undefined,'report-column-track');
      const fill=node('div',undefined,'report-column-fill');
      fill.style.height=(point.total/max*100)+'%';
      const web=node('span');
      web.style.height=(point.total?point.web/point.total*100:0)+'%';
      fill.append(web);
      baseline.append(fill);
      column.append(node('span',point.total?count(point.total):'','report-column-value'),baseline,node('span',point.label,'report-column-label'));
      chart.append(column);
    }
    const canvas=node('div',undefined,'report-chart-scroll');
    canvas.tabIndex=0;
    canvas.setAttribute('role','region');
    canvas.setAttribute('aria-label','Randevu grafiğini kaydır');
    canvas.append(chart);
    const details=node('details',undefined,'report-data');
    details.append(node('summary','Grafik verisini tablo olarak gör'),
      table('Oluşturulan randevu verisi',['Zaman','Toplam','Online'],series.map(p=>[p.label,count(p.total),count(p.web)])));
    section.append(legend,canvas,details);
    return section;
  }
  function distribution(title,values,labels,total) {
    const section=card(title), list=node('dl',undefined,'report-distribution');
    for(const key of Object.keys(labels)){
      const row=node('div');
      row.append(node('dt',labels[key]),node('dd',count(values[key])));
      list.append(row);
    }
    section.append(list);
    if(title==='Randevu sonuçları'){
      section.append(node('p',count(total)+' randevu seçili döneme planlandı.','muted'));
    }
    return section;
  }
  function serviceReport(services,includeFinance) {
    const section=card('En çok seçilen hizmetler');
    if(!services.length){
      section.append(node('p','Bu dönem için hizmet kaydı yok.','report-empty'));
      return section;
    }
    const byService=new Map();
    for(const row of services){
      if(!byService.has(row.serviceId))byService.set(row.serviceId,{name:row.name,bookings:row.bookings,completed:0,unpriced:0,amounts:[]});
      const item=byService.get(row.serviceId);
      item.completed+=row.completed;
      item.unpriced+=row.unpriced ?? 0;
      if(row.amount!=null){
        const amount=new Intl.NumberFormat('tr-TR',{style:'currency',currency:row.currency}).format(row.amount);
        item.amounts.push((row.minimumPriced?'En az ':'')+amount);
      }
    }
    const rows=[...byService.values()].sort((a,b)=>b.bookings-a.bookings || a.name.localeCompare(b.name,'tr'));
    const headings=['Hizmet','Randevu','Tamamlanan hizmet'];
    if(includeFinance)headings.push('Kayıtlı fiyat toplamı');
    section.append(table('Hizmete göre randevular',headings,rows.map(row=>{
      const cells=[row.name,count(row.bookings),count(row.completed)];
      if(includeFinance)cells.push([row.amounts.join(' + '),row.unpriced?count(row.unpriced)+' fiyatı belirsiz':''].filter(Boolean).join(' · ') || '—');
      return cells;
    })));
    if(includeFinance) section.append(node('p','Bu toplam, tamamlanan hizmetlerin randevu anındaki fiyatlarına dayanır. Gerçek tahsilat ve giderler kasa hareketlerinden hesaplanır.','muted'));
    return section;
  }
  function recentSelections({recent,range}) {
    const section=card('Son 20 randevu seçimi','report-private');
    if(!recent.length){
      section.append(node('p','Bu döneme planlanmış randevu yok.','report-empty'));
      return section;
    }
    const when=new Intl.DateTimeFormat('tr-TR',{dateStyle:'medium',timeStyle:'short',timeZone:range.zone});
    section.append(table('Son randevu seçimleri',['Müşteri','Hizmet','Şube','Randevu zamanı','Durum'],
      recent.map(row=>[row.customerName || 'İsimsiz',row.services || '—',row.branchName,when.format(new Date(row.startsAt)),statusNames[row.status]])));
    return section;
  }

  function financeReport(finance,branchName,openCash) {
    const section=card('Tahsilat, gider ve net kâr','cash-report');
    section.append(node('p','Tahsilat, iade ve giderler kayıttaki işlem tarihine göre toplanır.','muted'));
    const cashLink=()=>{const button=node('button','Kasayı aç','button secondary cash-more report-print');button.type='button';button.onclick=openCash;return button;};
    if(!finance?.totals.length){
      section.append(node('p','Bu dönemde geçerli kasa hareketi yok. Tahsilat veya gider kaydı eklediğinizde sonuçlar burada görünür.','report-empty'),cashLink());
      return section;
    }
    const money=globalThis.halletCashMoney;
    for(const row of finance.totals){
      const group=node('div');
      if(finance.totals.length>1)group.append(node('h4',row.currency,'cash-currency'));
      const stats=node('dl',undefined,'report-metrics');
      for(const [label,key,theme] of [
        ['Tahsilat','payments',''],['İadeler','refunds',''],['Kayıtlı giderler','expenses',''],
        ['Net kâr','profit','cash-profit'+(row.profit.startsWith('-')?' cash-negative':'')]
      ]){
        const tile=node('div',undefined,'report-metric '+theme);
        tile.append(node('dt',label),node('dd',money(row[key],row.currency)));
        stats.append(tile);
      }
      group.append(stats);
      if(row.commonExpenses!=='0.00')group.append(node('p','Hizmete dağıtılmamış ortak gider '+money(row.commonExpenses,row.currency),'muted'));
      section.append(group);
    }
    section.append(node('p',branchName
      ?'Net kâr, tahsilattan iade ve seçili şubenin kayıtlı giderleri düşülerek hesaplanır. İşletme geneline girilen giderler tüm şubeler raporunda yer alır.'
      :'Net kâr, tahsilattan iadeler ve tüm kayıtlı giderler düşülerek hesaplanır.','muted'));
    if(finance.services.length){
      section.append(node('h4','Hizmete göre kazanç','cash-currency'));
      section.append(table('Hizmetin tahsilatı ve gideri',['Hizmet','Tahsilat','İade','Doğrudan gider','Hizmet kazancı'],
        finance.services.map(row=>[row.name,...['payments','refunds','expenses','profit'].map(key=>money(row[key],row.currency))])));
      section.append(node('p','Hizmet kazancı, tahsilattan iade ve o hizmete bağlanan giderler düşülerek hesaplanır. Ortak giderler işletme toplamında gösterilir.','muted'));
    }
    section.append(cashLink());
    return section;
  }

  globalThis.renderOwnerReport=(target,data,openCash)=>{
    const {businessName,branchName,range,scheduled}=data;
    const hero=node('div',undefined,'report-summary');
    const first=day.format(new Date(range.first+'T00:00:00Z')), last=day.format(new Date(range.last+'T00:00:00Z'));
    hero.append(node('p',businessName+' · '+(branchName || 'Tüm şubeler'),'report-summary-business'),
      node('h3',first===last?first:first+' – '+last),
      node('p',data.webCustomers
        ?count(data.webCustomers)+' farklı müşteri bu dönemde Hallet üzerinden '+count(data.webCreated)+' online randevu oluşturdu.'
        :'Bu dönemde Hallet üzerinden online randevu oluşturan müşteri kaydı yok.'));
    const dual=node('div',undefined,'report-dual');
    dual.append(distribution('Randevu sonuçları',scheduled.statuses,statusNames,scheduled.total),distribution('Randevu kanalları',scheduled.sources,sourceNames));
    if(scheduled.unmarked){
      dual.firstElementChild.append(node('p',count(scheduled.unmarked)+' geçmiş randevu için sonuç henüz işaretlenmedi.','report-caution'));
    }
    const retention=node('p','Tekrar oranı, bu dönemde randevusunu tamamlayan ve aynı işletmede daha önce de tamamlanmış bir randevusu bulunan müşteriler üzerinden hesaplanır.','report-note');
    const finance=data.finance?[financeReport(data.finance,branchName,openCash)]:[];
    target.replaceChildren(hero,...finance,metrics(data),retention,trend(data),dual,serviceReport(data.services,Boolean(data.finance)),recentSelections(data));
  };
})();
