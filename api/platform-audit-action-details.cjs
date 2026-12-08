const {id}=require('./common.cjs');
const {operatorPermissionChanges}=require('./platform-permissions.cjs');

const field=(field,before,after)=>({field,...(before===undefined?{}:{before}),after});
const money=new Intl.NumberFormat('tr-TR',{style:'currency',currency:'TRY'});
const paymentMethods={cash:'Nakit',transfer:'Havale / EFT',other:'Diğer'};
const audiences={business:'İşletmeler',staff:'Personel',customer:'Üyeler'};
const ticketStatus=role=>role==='support'?'Yanıtlandı':role==='business'?'Açık':undefined;

const fixed={
  'user.ban':[field('Hesap erişimi','Açık','Askıya alındı')],
  'user.unban':[field('Hesap erişimi','Askıya alındı','Açık')],
  'billing.charge_void':[field('Borç kaydı durumu','Geçerli','İptal edildi')],
  'billing.payment_void':[field('Tahsilat kaydı durumu','Geçerli','İptal edildi')],
  'badge.grant':[field('Rozet görünürlüğü','Görünmüyor','Görünüyor')],
  'badge.revoke':[field('Rozet görünürlüğü','Görünüyor','Görünmüyor')],
  'announcement.archived':[field('Yayın durumu','Yayında','Yayından kaldırıldı')]
};

function operatorChanges(row,action){
  const initial=action==='operator.created';
  const changes=initial||row.previousPermissions!=null?
    operatorPermissionChanges(initial?{}:row.previousPermissions,row.currentPermissions):[];
  if(initial)changes.unshift(field('Yönetim erişimi',null,'Açık'));
  if(action==='operator.revoked')changes.unshift(field('Yönetim erişimi','Açık','Kapalı'));
  if(action==='operator.restored')changes.unshift(field('Yönetim erişimi','Kapalı','Açık'));
  return changes;
}

function supportReplyChanges(row){
  const changes=[field('Destek yanıtı',null,'Yanıt eklendi')];
  const previous=ticketStatus(row.previousRole);
  if(previous!=='Yanıtlandı')changes.push(field('Talep durumu',previous,'Yanıtlandı'));
  return changes;
}

// Ticket writers lock the parent ticket, so message IDs preserve their state transitions.
const detailSources={
  charges:{
    sql:`SELECT id eventId,amount_minor amount,DATE_FORMAT(due_on,'%d.%m.%Y') dueOn FROM platform_billing_charges WHERE id`,
    changes:row=>[field('Borç tutarı',null,money.format(Number(row.amount)/100)),field('Son ödeme tarihi',null,row.dueOn)]
  },
  payments:{
    sql:`SELECT id eventId,amount_minor amount,DATE_FORMAT(paid_on,'%d.%m.%Y') paidOn,method FROM platform_billing_payments WHERE id`,
    changes:row=>[field('Tahsilat tutarı',null,money.format(Number(row.amount)/100)),field('Ödeme tarihi',null,row.paidOn),
      field('Ödeme yöntemi',null,paymentMethods[row.method])]
  },
  operators:{
    sql:`SELECT e.id eventId,e.permissions_json currentPermissions,
      (SELECT p.permissions_json FROM platform_operator_actions p
       WHERE p.operator_id=e.operator_id AND p.id<e.id ORDER BY p.id DESC LIMIT 1) previousPermissions
      FROM platform_operator_actions e WHERE e.id`,
    changes:operatorChanges
  },
  'support-message':{
    sql:`SELECT e.id eventId,(SELECT p.author_role FROM support_messages p
      WHERE p.ticket_id=e.ticket_id AND p.id<e.id ORDER BY p.id DESC LIMIT 1) previousRole
      FROM support_messages e WHERE e.id`,
    changes:supportReplyChanges
  },
  'support-resolve':{
    sql:`SELECT t.id eventId,(SELECT m.author_role FROM support_messages m
      WHERE m.ticket_id=t.id ORDER BY m.id DESC LIMIT 1) previousRole FROM support_tickets t WHERE t.id`,
    changes:row=>[field('Talep durumu',ticketStatus(row.previousRole),'Çözüldü')]
  },
  'announcement-pub':{
    sql:'SELECT id eventId,audience,target_mode targetMode FROM platform_announcements WHERE id',
    changes:row=>[field('Yayın durumu',null,'Yayında'),field('Hedef kitle',null,audiences[row.audience]),
      field('Yayın kapsamı',null,row.targetMode==='all'?'Tüm platform':'Seçili işletmeler')]
  }
};

function immutableChanges(action,eventKey){
  if(Object.hasOwn(fixed,action))return fixed[action];
  if(action==='notification.retry'){
    const attempt=Number(eventKey.split('.')[1]);
    return [field('Bildirim durumu','Başarısız','Kuyrukta'),
      field('Yönetici yeniden gönderim sayısı',String(attempt-1),String(attempt))];
  }
}

async function readActionChangesBatch(conn,events){
  const results=new Map(),groups=new Map();
  for(const {source,eventKey,action} of events){
    const key=`${source}:${eventKey}`;
    const changes=immutableChanges(action,eventKey);
    results.set(key,changes??[]);
    if(changes||!Object.hasOwn(detailSources,source))continue;
    if(!groups.has(source))groups.set(source,new Map());
    groups.get(source).set(BigInt(id(eventKey)),{key,action});
  }
  for(const [source,group] of groups){
    const detail=detailSources[source];
    const ids=[...group.keys()];
    const rows=await conn.query(`${detail.sql} IN (${ids.map(()=>'?').join(',')})`,ids);
    for(const row of rows){
      const {key,action}=group.get(BigInt(row.eventId));
      results.set(key,detail.changes(row,action));
    }
  }
  return results;
}

async function readActionChanges(conn,source,eventKey,action){
  const results=await readActionChangesBatch(conn,[{source,eventKey,action}]);
  return results.get(`${source}:${eventKey}`);
}

module.exports={readActionChanges,readActionChangesBatch};
