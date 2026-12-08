# Hallet cPanel yayını

## Dizinler ve Passenger

Örnekte `HESAP` yerine cPanel kullanıcı adınızı ve `WEB` yerine **Domains** ekranında `randevu.example.com` için görünen Document Root yolunu kullanın. Örnek `WEB` yolu `/home/HESAP/public_html/hallet`.

| Kaynak | Yayın hedefi |
| --- | --- |
| `app.js`, `app.cjs`, `package*.json`, `api/`, `database/` ve uygulamanın derlenmiş `public/` içeriği | Özel uygulama kökü `/home/HESAP/apps/hallet/` |
| `public/.htaccess` içeriği | `WEB/.htaccess` dosyasına ekleyin |
| `public/_hallet-errors/` dizininin tamamı | `WEB/_hallet-errors/`, içindeki `.htaccess` dahil |

Proje kökünde `npm ci`, `npm run build:frontend` ve `npm run build:errors` çalıştırın. Özel uygulama köküne dosyaları yükleyip cPanel'in Node 20 veya üzeri ortamında `npm ci --omit=dev` çalıştırın. cPanel'de Node uygulamasının kökünü `apps/hallet`, adresini `randevu.example.com/`, ortamını `production` ve başlangıç dosyasını `app.js` olarak seçin. Veritabanı ve uygulama sırlarını cPanel'in uygulama ortam değişkenlerinden verin. Uygun yayın ayarları için [cPanel Node.js uygulama kılavuzu](https://docs.cpanel.net/knowledge-base/web-services/how-to-install-a-node.js-application/) ve [Passenger uygulama kökü ayarı](https://www.phusionpassenger.com/docs/references/config_reference/apache/#passengerapproot).

cPanel File Manager'da gizli dosyaları gösterin. `WEB/.htaccess` dosyasını yedekleyip proje bloğunu cPanel'in yönettiği Passenger ve AutoSSL bloklarının dışına ekleyin. Node'un ana sayfa, bakım modu, panel CSP'si ve müşteriye özel alan adı rotalarını çalıştırabilmesi için uygulamanın `index.html` dosyasını ve diğer arayüz dizinlerini özel uygulama kökündeki `public/` altında tutun. Apache, Document Root içindeki mevcut dosyaları doğrudan sunabilir. [Passenger statik dosya davranışı](https://www.phusionpassenger.com/docs/advanced_guides/troubleshooting/apache/troubleshooting/node/#static-assets-such-as-images-and-stylesheets-arent-being-displayed).

Ortak fotoğraf galerisi ilk kez açılırken uygulamanın veritabanı ortamında `node database/migrate.cjs --apply` ve ardından `node database/seed-service-gallery.cjs --apply` çalıştırın. Şema komutu mevcut galeriyi yükseltirken başlangıç kategorilerini aynı kimliklerle oluşturur. Başlangıç görselleri `database/assets/service-photos/` dizininden alınır. Seed tekrar çalıştırıldığında mevcut kategori ve yayın ayarları korunur. Önceki sürümde web köküne kopyalanmış `owner/service-gallery/` JPEG dosyalarını yayın paketinden çıkarın. Güncel galeri görsellerini Node yayın durumuna göre sunar.

Apache 2.4'te `mod_rewrite`, `mod_headers` ve Passenger etkin olmalı. Sağlayıcının ilgili Document Root'ta `AllowOverride FileInfo Options=Indexes,MultiViews` ya da gerekli direktifleri kapsayan eşdeğer izinleri vermesi gerekir. Dizin düzeyinde rewrite için sağlayıcı `FollowSymLinks` veya `SymLinksIfOwnerMatch` seçeneklerinden birini etkin tutmalıdır. Passenger direktifleri için sağlayıcının mevcut izinleri de geçerlidir. `mod_filter` ve `mod_deflate` varsa CSS, JavaScript ve SVG sıkıştırılır. [Apache AllowOverride](https://httpd.apache.org/docs/2.4/mod/core.html#allowoverride), [dizin düzeyinde rewrite](https://httpd.apache.org/docs/2.4/rewrite/htaccess.html), [mod_deflate](https://httpd.apache.org/docs/2.4/mod/mod_deflate.html).

## HTTPS ve alan adı doğrulaması

- Önce cPanel **SSL/TLS Status** ekranından AutoSSL sertifikasını doğrulayın. Ardından **Domains** ekranında Hallet alan adı için **Force HTTPS Redirect** ayarını etkinleştirin. `/.well-known/acme-challenge/`, `/.well-known/pki-validation/` ve `/.well-known/cpanel-dcv/` altındaki doğrulama dosyaları HTTP'den erişilebilir olmalı. `/.well-known/hallet-domain` Hallet'in mevcut uygulama rotasıdır. [cPanel HTTPS yönlendirmesi](https://docs.cpanel.net/cpanel/domains/redirects/), [AutoSSL doğrulama yolları](https://support.cpanel.net/hc/en-us/articles/360052772894-How-to-prevent-AutoSSL-from-following-redirects-in-Apache-includes).
- Apache HSTS'yi doğrudan TLS bağlantılarında yalnızca `randevu.example.com` için bir günlük `max-age` ile gönderir. TLS üst vekilde sonlanıyorsa HTTPS yönlendirmesi ve HSTS'yi güvenilir vekilin HTTPS uç noktasında yapılandırın. Müşteri alan adlarının sertifikalarını ve HTTPS politikalarını kendi uç noktalarında yönetin.

Apache TLS'yi doğrudan sonlandırıyorsa ve cPanel seçeneği yoksa, aşağıdaki sabit alan adı kuralını `.well-known` istisnasından ve gizli yol engelinden sonra ekleyin. Sertifika geçerli olmalı.

```apache
RewriteCond %{HTTP_HOST} ^randevu\.example\.com(?::80)?$ [NC]
RewriteCond %{HTTPS} !=on
RewriteCond %{ENV:REDIRECT_STATUS} ^$
RewriteRule ^ https://randevu.example.com%{REQUEST_URI} [R=308,L]
```

## Hata yanıtları ve doğrulama

Apache'nin işlediği hatalar yerel `ErrorDocument` hedefleriyle aynı HTTP durumunu korur. Hata dosyalarını Apache, Passenger'dan bağımsız sunar. Hata sayfaları `no-store` ve `noindex, nofollow` başlıklarıyla işaretlenir. Node'un API yanıtlarını, başlıklarını ve bakım sayfasını korumak için Passenger ve varsa mod_proxy hata yakalama ayarlarını kapalı tutun. Apache'nin isteği erken reddettiği durumlarda ve vekilin kendi ürettiği hatalarda, yanıtı hatayı üreten katman belirler. [Apache ErrorDocument](https://httpd.apache.org/docs/2.4/mod/core.html#errordocument), [PassengerErrorOverride](https://www.phusionpassenger.com/docs/references/config_reference/apache/#passengererroroverride).

Passenger 6.0.23 veya üzerindeyse sağlayıcı, uygulama başlatma hataları için ilgili sanal sunucuya veya dizin yapılandırmasına `PassengerCustomErrorPage WEB/_hallet-errors/500.html` ekleyebilir. `WEB` yerine sunucudaki tam yolu girin. [PassengerCustomErrorPage](https://www.phusionpassenger.com/docs/references/config_reference/apache/#passengercustomerrorpage).

Yerel Apache 2.4.58 testinde yapılandırılmış 38 durumun tamamı ilgili Hallet sayfasını durum kodunu koruyarak döndürdü. Basic Auth, engellenen dosyalar, dizin listeleme, AutoSSL yolları, CSS sıkıştırması, HTTPS başlıkları ve örnek bir arka uçtan gelen API JSON yanıtları da doğrulandı. Yerel Apache'de Passenger bulunmadığı için Passenger başlatma ve cPanel yönlendirme kontrollerini staging'de yapın.

Staging'de başlıkları ve gövdeleri GET ile kontrol edin. Aşağıdaki örnekte alan adını staging adresiyle değiştirin.

```bash
base=https://randevu.example.com
curl -sS -i "$base/healthz"
curl -sS -i "$base/api/v1/__olmayan_rota__"
curl -sS -i -H 'Accept: text/html' "$base/__olmayan_sayfa__"
curl -sS -i "$base/.env.local"
curl -sS -i "$base/_hallet-errors/503.html"
curl -sS --compressed -D - -o /dev/null "$base/_hallet-errors/style.css"
```

`/healthz` 200 JSON, bilinmeyen API rotası 404 JSON, tarayıcı HTML istediğinde bilinmeyen sayfa 404 HTML, engellenen dosya 403 Hallet sayfası dönmeli. `/_hallet-errors/503.html` dosyasına doğrudan istek 200 önizleme verir. Staging'de Passenger durdurulduğunda bu dosyayı, CSS'yi ve logoyu yeniden kontrol edin. Ayrıca mevcut müşteri alan adı, kanonik salon yönlendirmesi, HTTPS oturum çerezleri, panel CSP'si ve AutoSSL yenilemesi cPanel ortamında doğrulanmalı.
