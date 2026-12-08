const path = require('node:path');
const nodemailer = require('nodemailer');
const {id,salonSlug} = require('./common.cjs');

const logoId='hallet-logo@hallet.local';
const logoAttachment={filename:'hallet-wordmark.png',path:path.join(__dirname,'..','public','brand','hallet-wordmark.png'),cid:logoId};
const htmlEntities={'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'};
const escaped=value=>value.replace(/[&<>"']/g,character=>htmlEntities[character]);

function messageShell(heading,content){
  return `<!doctype html><html lang="tr"><body style="margin:0;background:#f3f1ef;color:#2b2028;font:16px/1.55 Arial,sans-serif">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f3f1ef"><tr><td align="center" style="padding:30px 14px">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:512px;border-spacing:0;background:#fffdfa;border:1px solid #e9ddd5;border-radius:20px">
<tr><td style="padding:26px 28px 14px"><img src="cid:${logoId}" width="112" height="32" alt="Hallet" style="display:block;width:112px;height:auto"></td></tr>
<tr><td style="padding:0 28px 25px">
<h1 style="margin:0 0 9px;font-size:26px;line-height:1.2">${heading}</h1>
${content}
</td></tr></table></td></tr></table></body></html>`;
}

function validSupportContact({email,subject,ticketId,businessSlug}){
  try{
    id(ticketId);
    salonSlug(businessSlug);
  }catch{
    return false;
  }
  return typeof email==='string'&&email.length<=254&&/^[^@\s<>,;"]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i.test(email)&&
    typeof subject==='string'&&Boolean(subject.trim())&&[...subject].length<=140&&!/[\r\n]/.test(subject);
}

function createVerificationMailer(env=process.env,{createTransport=nodemailer.createTransport}={}) {
  const {SMTP_HOST:host, SMTP_PORT:portValue, SMTP_USER:user, SMTP_PASS:pass}=env;
  const port=Number(portValue || 465);
  const secure=env.SMTP_SECURE!=='false';
  const ready=Boolean(host && user && pass && Number.isInteger(port) && port>0 && port<=65535);
  const transport=ready ? createTransport({
    host,port,secure,requireTLS:!secure,auth:{user,pass},
    connectionTimeout:6500,greetingTimeout:6500,socketTimeout:10000,
    disableUrlAccess:true
  }) : null;

  const localOrigin='http://127.0.0.1:'+Number(env.PORT||3000);
  const publicOrigin=env.HALLET_PUBLIC_ORIGIN||localOrigin;

  async function sendCode({email,code,expiresInMinutes,purpose}) {
    if(!transport)throw new Error('SMTP yapılandırması eksik.');
    const existing=purpose==='customer-signup-existing';
    const customer=purpose==='customer-signup' || existing;
    const business=purpose==='business-signup';
    const reset=purpose==='password-reset';
    if(!existing && (!/^\d{6}$/.test(code) || !Number.isInteger(expiresInMinutes) || expiresInMinutes<1)){
      throw new Error('Geçersiz e-posta doğrulama bilgisi.');
    }
    const subject=existing?'Hallet müşteri hesabınıza giriş':
      reset?'Hallet parola sıfırlama kodu':customer?'Hallet müşteri hesabı doğrulama kodu':
      business?'Hallet işletme hesabı doğrulama kodu':'Hallet Google hesabı doğrulama kodu';
    const heading=existing?'Hallet hesabınıza giriş yapın':
      reset?'Parolanızı sıfırlayın':customer || business?'E-posta adresinizi doğrulayın':'Gmail adresinizi doğrulayın';
    const instruction=existing?'Bu e-posta adresiyle zaten bir Hallet müşteri hesabı var. Hallet’te hesabınıza giriş yapabilirsiniz.':
      reset?'Bu kodu Hallet’te açık olan parola sıfırlama ekranına girin.':
      customer?'Bu kodu Hallet müşteri hesabınızı oluşturduğunuz ekrana girin.':
      business?'Bu kodu Hallet işletme hesabınızı oluşturduğunuz ekrana girin.':
      'Bu kodu Hallet’te Gmail adresinizi bağladığınız ekrana girin.';
    const ignore='Bu işlemi siz başlatmadıysanız e-postayı yok sayabilirsiniz.';
    const plainCode=existing?'':(reset?'Parola sıfırlama kodunuz':subject+'nuz')+': '+code+'\n\n';
    const plainInstruction=customer || business || reset?instruction:'Kodu Gmail adresinizi bağladığınız Hallet ekranına girin.';
    const plainExpiry=existing?'':' Kod '+expiresInMinutes+' dakika geçerlidir.';
    const htmlCode=existing?'':`<p style="margin:0 0 16px;padding:14px 18px;border:1px solid #f1c9ba;border-radius:12px;background:#fff0e9;color:#892a17;text-align:center;font:bold 29px/1.3 monospace;letter-spacing:5px">${code}</p>
<p style="margin:0 0 8px;color:#584b4f">Kod <strong>${expiresInMinutes} dakika</strong> geçerlidir.</p>`;
    return transport.sendMail({
      from:{name:'Hallet',address:user},to:email,
      subject,
      text:plainCode+plainInstruction+plainExpiry+'\n\n'+ignore,
      html:messageShell(heading,`<p style="margin:0 0 20px">${instruction}</p>
${htmlCode}
<p style="margin:0;color:#584b4f">${ignore}</p>`),
      attachments:[logoAttachment]
    });
  }

  async function sendPasswordChanged({email}){
    if(!transport)throw new Error('SMTP yapılandırması eksik.');
    const subject='Hallet parolanız değiştirildi';
    const instruction='Yeni parolanızla Hallet’e giriş yapabilirsiniz.';
    const notice='Bu işlemi siz yapmadıysanız, hemen yeni bir parola belirleyin ve Hallet Destek ile iletişime geçin.';
    return transport.sendMail({
      from:{name:'Hallet',address:user},to:email,subject,
      text:subject+'\n\n'+instruction+'\n\n'+notice,
      html:messageShell(subject,`<p style="margin:0 0 14px">${instruction}</p><p style="margin:0;color:#584b4f">${notice}</p>`),
      attachments:[logoAttachment]
    });
  }

  async function sendSupportReply({email,subject,ticketId,businessSlug}){
    if(!transport)throw new Error('SMTP yapılandırması eksik.');
    if(!validSupportContact({email,subject,ticketId,businessSlug})){
      throw Object.assign(new Error('Geçersiz destek e-postası bilgisi.'),{code:'SUPPORT_MAIL_INPUT'});
    }
    const url=new URL('/isletme/'+businessSlug,publicOrigin);
    url.searchParams.set('destek',String(ticketId));
    url.hash='destek';
    const heading='Destek talebiniz yanıtlandı';
    const description='Hallet Destek ekibinin yanıtını işletme panelinizde görebilirsiniz.';
    const instruction='Konuşmayı işletme panelinizden sürdürebilirsiniz.';
    const html=messageShell(heading,`<p style="margin:0 0 18px;color:#584b4f">${description}</p>
<div style="margin:0 0 22px;padding:14px 16px;border:1px solid #f4d6cb;border-radius:12px;background:#fff4ef;overflow-wrap:anywhere">
<p style="margin:0 0 4px;color:#892a17;font-size:13px;font-weight:bold">Destek talebi #${ticketId}</p>
<p style="margin:0;font-weight:bold">${escaped(subject)}</p>
</div>
<p style="margin:0 0 18px"><a href="${escaped(url.href)}" style="display:inline-block;padding:11px 17px;border-radius:10px;background:#aa270f;color:#fff;font-weight:bold;text-decoration:none">Yanıtı görüntüle</a></p>
<p style="margin:0;color:#584b4f;font-size:14px">${instruction}</p>`);
    return transport.sendMail({
      from:{name:'Hallet',address:user},to:email,subject:heading+' · #'+ticketId,
      text:heading+'\n\nDestek talebi #'+ticketId+' · '+subject+'\n\n'+description+'\n'+url.href+'\n\n'+instruction,
      html,attachments:[logoAttachment]
    });
  }

  async function sendReturnReminder({email,appointmentId,businessSlug,businessName,branchName,serviceName,staffName},{local=false}={}){
    if(!transport)throw new Error('SMTP yapılandırması eksik.');
    const origin=local?localOrigin:publicOrigin;
    const repeat=new URL('/s/'+salonSlug(businessSlug),origin);
    repeat.searchParams.set('repeat',id(appointmentId));
    const preferences=new URL('/hesabim#iletisim',origin);
    const heading='Yeniden randevu almak ister misiniz?';
    const description='Son ziyaretinizin üzerinden üç hafta geçti. Tercihlerinizi yeniden seçmeden yeni bir tarih ve saat bulabilirsiniz.';
    const visit=[businessName,branchName,staffName,serviceName].filter(Boolean);
    const explanation='Bu hatırlatmayı Hallet hesabınızda açtığınız için aldınız.';
    const text=[heading,description,visit.join(' · '),`Yeniden randevu al: ${repeat.href}`,
      `${explanation} İletişim tercihleri: ${preferences.href}`].join('\n\n');
    const html=messageShell(heading,`<p style="margin:0 0 18px;color:#584b4f">${description}</p>
<div style="margin:0 0 20px;padding:14px 16px;background:#fff0e9;border:1px solid #f1c9ba;border-radius:12px;overflow-wrap:anywhere">
<strong>${escaped(businessName)}</strong><br>${visit.slice(1).map(escaped).join(' · ')}</div>
<p style="margin:0 0 20px"><a href="${escaped(repeat.href)}" style="display:inline-block;padding:11px 17px;border-radius:10px;background:#aa270f;color:#fff;font-weight:bold;text-decoration:none">Yeniden randevu al</a></p>
<p style="margin:0;color:#584b4f;font-size:14px">${explanation} <a href="${escaped(preferences.href)}" style="color:#892a17">İletişim tercihleri</a></p>`);
    return transport.sendMail({from:{name:'Hallet',address:user},to:email,subject:'Hallet · Yeniden randevu hatırlatması',text,html,attachments:[logoAttachment]});
  }

  return {ready,sendCode,sendPasswordChanged,sendSupportReply,sendReturnReminder,verify:()=>transport ? transport.verify() : Promise.resolve(false)};
}

module.exports={createVerificationMailer};
