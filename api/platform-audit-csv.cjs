const {Readable}=require('node:stream');
const {pipeline}=require('node:stream/promises');
const {DateTime}=require('luxon');
const {platformAuditExport}=require('./platform-audit.cjs');

const zone='Europe/Istanbul';
const headers=['Kayıt kimliği','Tarih ve saat (İstanbul)','Yönetici','Yönetici e-postası','İşletme','İşletme kimliği',
  'Kapsam','İşlem türü','İşlem kodu','Hedef','Ortam','Gerekçe','Değişen alan','Eski değer','Yeni değer','Detay durumu'];
const scopes={business:'İşletme',selected:'Seçili işletmeler',platform:'Platform geneli'};
const environments={local:'Yerel ortam',production:'Yayın ortamı'};

function csvLine(cells){
  return cells.map(cell=>{
    const input=String(cell??'');
    // Spreadsheet applications can evaluate formulas even inside quoted CSV fields.
    const value=/^[\r\n\t]|^[\s\p{Cc}\p{Cf}]*[=+\-@＝＋－＠]/u.test(input)?"'"+input:input;
    return '"'+value.replaceAll('"','""')+'"';
  }).join(';')+'\r\n';
}

function changeValue(change,key){
  if(!Object.hasOwn(change,key))return 'Kaydedilmedi';
  return change[key]==null||change[key]===''?'Boş':change[key];
}

function* recordLines({event,captured,changes}){
  const date=DateTime.fromJSDate(event.createdAt,{zone}).toFormat('yyyy-LL-dd HH:mm:ss');
  const common=[event.id,date,event.actorName,event.actorEmail,event.businessName??event.businessSlug,event.businessId,
    scopes[event.businessScope],event.label,event.action,event.target,
    Object.hasOwn(environments,event.environmentScope)?environments[event.environmentScope]:event.environmentScope,event.reason];
  if(!changes.length){
    yield csvLine([...common,'','','',captured?'Alan değeri değişmedi':'Alan değerleri saklanmamış']);
    return;
  }
  for(const change of changes){
    yield csvLine([...common,change.field,changeValue(change,'before'),changeValue(change,'after'),captured?'Kaydedildi':'Kayıtlı bilgilerden']);
  }
}

async function writePlatformAuditCsv(conn,input,res){
  const rows=platformAuditExport(conn,input);
  // Validate filters and finish the first database batch before committing download headers.
  const first=await rows.next();
  if(res.destroyed){await rows.return();return;}
  const filename='hallet-islem-gecmisi-'+DateTime.now().setZone(zone).toISODate()+'.csv';
  res.writeHead(200,{'Content-Type':'text/csv; charset=utf-8','Content-Disposition':`attachment; filename="${filename}"`,
    'Cache-Control':'no-store','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff'});
  async function* output(){
    yield '\uFEFF'+csvLine(headers);
    if(!first.done)yield* recordLines(first.value);
    for await(const row of rows)yield* recordLines(row);
  }
  try{
    await pipeline(Readable.from(output(),{objectMode:false}),res);
  }finally{
    await rows.return();
  }
}

module.exports={writePlatformAuditCsv};
