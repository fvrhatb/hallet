const fs = require('node:fs');
const path = require('node:path');

const publicDirectory = path.resolve(__dirname, '../public');
const errorDirectory = path.join(publicDirectory, '_hallet-errors');

const errorPages = {
  400: ['İsteği okuyamadık', 'Bağlantıyı kontrol edin. Bir form gönderiyorsanız alanları gözden geçirip tekrar deneyin.'],
  401: ['Oturum açmanız gerekiyor', 'Bu sayfayı görmek için ilgili hesabınızla oturum açıp bağlantıyı tekrar açın.'],
  402: ['Ödeme gerekiyor', 'Bu işlemi tamamlamak için ödeme gerekebilir. Hesabınızdaki ödeme durumunu kontrol edin.'],
  403: ['Bu sayfaya erişiminiz yok', 'Doğru hesapla oturum açtığınızı kontrol edin. Erişim gerekiyorsa hesabınızın yöneticisiyle görüşün.'],
  404: ['Bu sayfayı bulamadık', 'Bağlantı hatalı olabilir veya sayfa taşınmış olabilir. Adresi kontrol edin ya da ana sayfadan devam edin.'],
  405: ['Bu işlem burada kullanılamıyor', 'İşlemi başlattığınız sayfaya dönün ve oradaki işlem düğmesini kullanın.'],
  406: ['İstenen biçimi sunamıyoruz', 'Sayfayı güncel bir tarayıcıyla açmayı deneyin.'],
  407: ['Ağ oturumu gerekli', 'Bağlandığınız ağın proxy sunucusu kimlik doğrulaması istiyor. Ağ ayarlarınızı kontrol edin veya ağ yöneticinize danışın.'],
  408: ['İstek zamanında tamamlanmadı', 'İnternet bağlantınızı kontrol edin. Bir işlem gönderdiyseniz tekrar denemeden önce sonucuna bakın.'],
  409: ['İşlem güncel bilgilerle çakıştı', 'Sayfayı yenileyip güncel bilgileri kontrol edin, ardından işlemi tekrar deneyin.'],
  410: ['Bu sayfa kaldırıldı', 'Elinizdeki bağlantı artık geçerli değil. Aradığınız bölüme ana sayfadan ulaşmayı deneyin.'],
  411: ['Veri boyutu eksik', 'Kullandığınız uygulama gönderilen verinin boyutunu belirtmeli. İşlemi sayfadaki formdan tekrar başlatın.'],
  412: ['İşlem koşulları değişti', 'Görüntülediğiniz bilgiler değişmiş olabilir. Sayfayı yenileyip işlemi yeniden başlatın.'],
  413: ['Gönderilen veri çok büyük', 'Yüklediğiniz dosyanın boyutunu küçültün veya daha az veri göndererek tekrar deneyin.'],
  414: ['Bağlantı çok uzun', 'Ana sayfayı açın ve aynı bölüme site içindeki bağlantıları kullanarak ulaşmayı deneyin.'],
  415: ['Dosya veya veri biçimi desteklenmiyor', 'İşlem ekranında belirtilen biçimlerden birini kullanarak tekrar deneyin.'],
  416: ['İstenen dosya bölümü kullanılamıyor', 'Dosyayı baştan açmayı veya indirmeyi yeniden başlatmayı deneyin.'],
  417: ['İstek koşulu desteklenmiyor', 'Kullandığınız uygulama bağlantı için desteklenmeyen bir koşul belirtti. İşlemi güncel bir tarayıcıda deneyin.'],
  421: ['İstek yanlış sunucuya ulaştı', 'Adres çubuğundaki alan adını kontrol edin. Ardından bağlantıyı yeni bir tarayıcı sekmesinde açın.'],
  422: ['Gönderilen bilgileri işleyemedik', 'Formdaki alanları ve dosyaları kontrol edin. Gerekli düzeltmeleri yaptıktan sonra tekrar gönderin.'],
  423: ['Bu kayıt şu anda kilitli', 'Kayıt üzerinde devam eden bir işlem olabilir. Bir süre bekleyip tekrar deneyin.'],
  424: ['Bağlı işlem tamamlanamadı', 'Önceki adımın tamamlandığını kontrol edin, ardından işlemi baştan deneyin.'],
  426: ['Bağlantıyı güncellemeniz gerekiyor', 'Bu sayfa farklı bir bağlantı protokolü gerektiriyor. Tarayıcınızı güncelleyip bağlantıyı tekrar açın.'],
  428: ['Güncel bilgilerle tekrar deneyin', 'İşleme devam etmek için sayfayı yenileyin ve güncel bilgileri kontrol ettikten sonra işlemi başlatın.'],
  429: ['Çok sık istek gönderildi', 'Biraz bekleyin ve ardından tekrar deneyin.'],
  431: ['Tarayıcının gönderdiği bilgiler çok büyük', 'Bağlantıyı önce gizli bir sekmede açın. Sorun çözülürse bu siteye ait çerezleri temizleyin.'],
  451: ['Sayfa yasal nedenlerle kullanılamıyor', 'Bu içeriğe erişim yasal bir kısıtlama nedeniyle kapalı. Sitenin diğer bölümlerine ana sayfadan ulaşabilirsiniz.'],
  500: ['Beklenmeyen bir sorun oluştu', 'Sayfayı biraz sonra tekrar açın. Bir işlem gönderdiyseniz tekrar denemeden önce sonucunu kontrol edin.'],
  501: ['Bu işlem desteklenmiyor', 'Sunucu bu işlemi desteklemiyor. Ana sayfadaki bağlantıları kullanarak tekrar deneyin.'],
  502: ['Sunucudan geçerli yanıt alınamadı', 'Sayfa şu anda yüklenemiyor. Bir süre bekleyip bağlantıyı yeniden açın.'],
  503: ['Hallet geçici olarak kullanılamıyor', 'Hizmete şu anda erişilemiyor. Biraz bekleyip sayfayı tekrar açın.'],
  504: ['Sunucu zamanında yanıt vermedi', 'Sayfayı biraz sonra yeniden açın. Bir işlem gönderdiyseniz tekrarlamadan önce sonucunu kontrol edin.'],
  505: ['HTTP sürümü desteklenmiyor', 'Sunucu, tarayıcınızın veya uygulamanızın kullandığı HTTP sürümünü desteklemiyor. Güncel bir tarayıcıyla tekrar deneyin.'],
  506: ['Sayfanın uygun sürümü seçilemedi', 'Sunucu sayfanın hangi sürümünü göstereceğini belirleyemedi. Ana sayfadan yeniden ulaşmayı deneyin.'],
  507: ['Sunucuda yeterli alan yok', 'Sunucu şu anda işleminizi kaydedemiyor. Bir süre bekledikten sonra tekrar deneyin.'],
  508: ['İşlem bir döngüye girdi', 'Sunucu işlemi tamamlarken aynı adımı yineledi. Ana sayfaya dönüp işlemi yeniden başlatmayı deneyin.'],
  510: ['İstek ek destek gerektiriyor', 'Sunucu bu işlem için ek bir bağlantı özelliği istiyor. Bağlantıyı güncel bir tarayıcıyla açmayı deneyin.'],
  511: ['Ağa giriş yapmanız gerekiyor', 'Önce bağlı olduğunuz ağın giriş ekranını tamamlayın, ardından bu sayfayı tekrar açın.'],
};

function renderErrorPage(code, [title, message]) {
  return `<!doctype html>
<html lang="tr">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="robots" content="noindex">
  <meta name="theme-color" content="#f5f2ee">
  <link rel="icon" href="/_hallet-errors/favicon.ico">
  <link rel="stylesheet" href="/_hallet-errors/style.css">
  <title>${title} | Hata ${code} · Hallet</title>
</head>
<body>
  <main class="error-card" aria-labelledby="error-title">
    <header class="brand">
      <img src="/_hallet-errors/hallet-wordmark.png" alt="Hallet" width="114" height="32">
    </header>
    <div class="error-copy">
      <h1 id="error-title">${title}</h1>
      <p>${message}</p>
      <a class="home" href="/">Ana sayfaya dön<span aria-hidden="true">→</span></a>
    </div>
    <p class="status"><span class="status-label">Hata kodu</span> <strong>${code}</strong></p>
  </main>
</body>
</html>
`;
}

fs.mkdirSync(errorDirectory, { recursive: true });

for (const [code, content] of Object.entries(errorPages)) {
  fs.writeFileSync(path.join(errorDirectory, `${code}.html`), renderErrorPage(code, content));
}

fs.copyFileSync(path.join(publicDirectory, 'hallet-logo.png'), path.join(errorDirectory, 'hallet-logo.png'));
fs.copyFileSync(path.join(publicDirectory, 'brand', 'hallet-wordmark.png'), path.join(errorDirectory, 'hallet-wordmark.png'));
fs.copyFileSync(path.join(publicDirectory, 'brand', 'hallet-favicon.ico'), path.join(errorDirectory, 'favicon.ico'));
