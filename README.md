<div align="center">

<img src="public/brand/hallet-wordmark.png" alt="Hallet" width="170">

# Kendi randevu platformunu kur

**Hallet**, kuaförler ve randevuyla çalışan işletmeler için kendi sunucunda çalıştırabileceğin bir randevu ve işletme yönetimi platformu. Her işletme kendi randevu sayfasını, şubelerini, ekibini ve ajandasını yönetir.

[Canlı ürün](https://hallet.ferhatb.com/) · [Kurulum](#hızlı-kurulum) · [Paneller](#paneller) · [Seviyeler, rozetler ve Market](#seviyeler-rozetler-ve-market)

</div>

![Hallet randevu ekranının örnek işletme görünümü](public/booking/landing-demo-randevu.jpg)

## Paneller

| Ekran | Neler yapılabilir? |
| --- | --- |
| **Müşteri** · `/salonlar`, `/s/<işletme>`, `/hesabim` | Hizmet, şube ve personel seçip güncel müsait saatlerden randevu alır. İşletmenin belirlediği süreler içinde randevusunu taşır veya iptal eder. Üyeler geçmiş randevularını görür, aynı seçimlerle yeniden randevu alır ve iletişim tercihlerini yönetir. |
| **Personel** · `/panel/<işletme>` | Kendisine atanan randevuları, vardiyalarını ve izinlerini görür. Profilini ve Telegram bağlantısını yönetir. İşletme seviye programını açtıysa puanını, seviyesini ve kazanabileceği rozetleri takip eder. |
| **İşletme** · `/isletme/<işletme>` | Günlük ve haftalık ajandayı, manuel randevuları, şubeleri, ekibi, hizmet fiyatlarını, vardiyaları, kampanyaları ve müşteri randevu kurallarını yönetir. Şube bazında yetki verir. Tahsilat, iade ve giderleri kaydedip tekrar gelen müşterileri, iptalleri ve hizmet bazında kazancı raporlar. Özel alan adı, galeri, abonelik, Market, duyuru ve destek ekranlarına erişir. |
| **Hallet Yönetim** · `/hallet-admin` | İşletmeleri, kullanıcıları, paketleri, abonelikleri ve manuel faturalandırmayı yönetir. Randevu trafiğini, bildirimleri ve zamanlanmış görevleri izler. Duyuru ve destek taleplerini, rozet ve seviyeleri, Market’i, görsel galeriyi, entegrasyonları ve bakım modunu yönetir. Yönetici yetkilerini sınırlar ve işlem geçmişini inceler. |

| İşletme ajandası | İşletme raporları |
| --- | --- |
| ![Örnek haftalık randevu ajandası](public/booking/landing-demo-ajanda.jpg) | ![Örnek müşteri dönüşü ve hizmet kazancı raporu](public/booking/landing-demo-raporlar.jpg) |

## Seviyeler, rozetler ve Market

- **Seviyeler.** Puan kuralları işletme ve personel için ayrı işler. Hallet Yönetim puanları, seviye eşiklerini ve rozetleri düzenler. İşletme kendi programını açıp kapatabilir. Personel bir sonraki seviyeye kalan puanı panelinden görür.
- **Rozetler.** Kıdem rozetleri 2, 4, 6, 8 ve 12 aylık aşamalara göre hesaplanır. Özel rozetler ve hesap yaşı, işletmenin kazandığı diğer rozetlerle birlikte gösterilebilir. Seviye rozetinin adı, görseli ve açıldığı seviye yönetimden düzenlenir.
- **Market.** İşletmeler koleksiyon rozeti, kart teması ve süreli vitrin görünümünü önizleyip Market kredisiyle alabilir. Süreli görünümler sona erdiğinde kart kalıcı görünümüne döner. Hallet Yönetim ürünleri, koleksiyonları, fiyatları ve işletme kredilerini yönetir.
- **Abonelik ve faturalandırma.** Paketler, şube ve personel limitleri, dönemler ve ödemeler yönetilebilir. Tahsilat ve abonelik ödeme kayıtları manuel girilir.

## Hızlı kurulum

**Gereksinimler:** Node.js **24 LTS** önerilir, MariaDB **11.4 veya üstü**, npm, TLS ile erişilebilen bir veritabanı ve `utf8mb4` kodlaması. Şema MariaDB’nin `WITHOUT OVERLAPS` kısıtını kullanır. Redis gerekmez.

### 1. Depoyu indir

```sh
git clone https://github.com/fvrhatb/hallet.git
cd hallet
npm ci
npm run build:frontend
npm run build:errors
cp .env.example .env.local
```

Windows PowerShell’de son komut için `Copy-Item .env.example .env.local` kullan.

### 2. Veritabanını bağla

MariaDB’de Hallet’e ayrılmış bir veritabanı ve kullanıcı oluştur. Kullanıcıya yalnız bu veritabanında şemayı kurup uygulamayı çalıştırmaya yetecek izinleri ver. Veritabanı kodlaması için örnek:

```sql
CREATE DATABASE hallet CHARACTER SET utf8mb4 COLLATE utf8mb4_turkish_ci;
```

`.env.local` dosyasında `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER` ve `DB_PASSWORD` değerlerini doldur. MariaDB sunucusunun sertifika zinciri sistemde tanınmıyorsa CA dosyasını `DB_SSL_CA_FILE` ile tanımla. `DB_HOST` değeri sertifikadaki adla eşleşmeli. Ardından API sırrını üret ve çıktıyı `HALLET_API_SECRET` alanına yaz.

```sh
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
node --env-file=.env.local database/migrate.cjs --apply
```

Sonraki güncellemelerde yeni migration’ları aynı komutla uygula. Durumu görmek için `--apply` seçeneğini çıkar.

### 3. İlk platform yöneticisini tanımla

`HALLET_PLATFORM_ADMIN_EMAIL` alanına kendi adresini yaz. Aşağıdaki komut 24 karakterlik rastgele parola ve uygulamanın beklediği özeti üretir. Parolayı parola yöneticinde sakla, özeti `HALLET_PLATFORM_ADMIN_PASSWORD_HASH` alanına yaz.

```sh
node -e "const p=require('node:crypto').randomBytes(18).toString('base64url'); require('./api/staff.cjs').hashPassword(p).then(h=>console.log(['Parola: '+p,'HALLET_PLATFORM_ADMIN_PASSWORD_HASH='+h].join('\n')))"
```

### 4. Başlat ve ilk işletmeyi aç

```sh
node --env-file=.env.local app.cjs
```

Ana sayfa [localhost:4387](http://127.0.0.1:4387/), platform yönetimi [localhost:4387/hallet-admin](http://127.0.0.1:4387/hallet-admin), sağlık kontrolü [localhost:4387/healthz](http://127.0.0.1:4387/healthz).

- **İşletme kaydı.** SMTP’yi yapılandırıp `/isletme-kayit` üzerinden bir işletme oluştur. İlk kurulumda şube saatlerini, ekibi, vardiyaları ve hizmetleri ayarla.
- **Örnek salon.** E-posta sağlayıcısı olmadan yerelde müşteri ve işletme ekranını denemek için sadece test veritabanında `HALLET_OWNER_PASSWORD` değerine kendine ait en az 12 karakterlik bir parola ver. Aşağıdaki komut örnek salonu, bir şubeyi, hizmeti, personeli ve çalışma saatlerini kurar. Ardından `/s/ornek-salon` ve `/isletme/ornek-salon` adreslerini aç. Komut tamamlanınca `HALLET_OWNER_PASSWORD` değerini ortamdan kaldır.

```sh
node --env-file=.env.local database/seed-demo.cjs --apply sahip@example.test
```

- **İsteğe bağlı içerik.** Hizmet fotoğrafı galerisi için `node --env-file=.env.local database/seed-service-gallery.cjs --apply` çalıştır. Market ürünleri ve kredileri Hallet Yönetim’den düzenlenebilir.

## Entegrasyonlar ve yayın

| Entegrasyon | Kurulum |
| --- | --- |
| **SMTP** | E-posta ile kayıt ve doğrulama, şifre sıfırlama, destek yanıtı ve müşteri hatırlatmaları için `SMTP_*` değerlerini tanımla. Üretimde `HALLET_PUBLIC_ORIGIN` HTTPS adresin olmalı. |
| **Google** | Bir Web OAuth istemcisi oluştur, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` ve `GOOGLE_REDIRECT_URI` değerlerini gir. Callback adresi `<köken>/api/v1/staff/google/callback` biçiminde ve sağlayıcı kaydıyla birebir aynı olmalı. |
| **Twilio ve Telegram** | SMS doğrulama, WhatsApp şablonları ve Telegram botu ayrı ayrı açılabilir. Kullanacağın kanalların ayarlarını kendi hesaplarından al. Gönderim durumunu Hallet Yönetim’den kontrol et. |
| **Bildirim çalışanı** | Üretimde aynı veritabanı ve entegrasyon kapsamını kullanarak `node --env-file=/özel/yol/hallet.env api/notification-worker.cjs` komutunu dakikada bir çalıştır. Aynı anda ikinci bir çalışan başlatmayı zamanlayıcı kilidiyle önle. |
| **Özel alan adı** | İşletme DNS üzerinden sahipliğini doğrular. Kendi HTTPS giriş noktan, geçerli sertifika ve korunmuş `Host` başlığı gerekir. [Özel alan adı yapılandırması](database/README.md#özel-alan-adlarının-yayına-alınması) |

Üretimde HTTPS ve ortam sırlarını sunucu tarafında tut. Arka uç portunu ters vekilin arkasında çalıştır. `HALLET_INTEGRATION_SCOPE` değerini üretim web sürecinde ve bildirim çalışanında aynı, yerel/test ortamlarında ayrı ayarla. cPanel ve Passenger için [yayın rehberini](CPANEL-YAYIN.md) kullan.

## Dosyalar ve testler

| Yol | İçerik |
| --- | --- |
| [`app.cjs`](app.cjs), [`app.js`](app.js) | HTTP sunucusu ve Passenger giriş dosyası |
| [`api/`](api/) | Randevu, oturum, paneller, rapor, seviye, rozet, Market ve bildirim servisleri |
| [`database/`](database/) | Migration’lar, bağlantı yapılandırması ve isteğe bağlı örnek veri araçları |
| [`public/`](public/) | Ana sayfa, müşteri ekranı, paneller, görseller ve tarayıcı dosyaları |
| [`frontend/`](frontend/) | Sass, hareket kitaplığı paketi ve derleme araçları |

```sh
npm test
node --env-file=.env.local api/integration.cjs
```

Veritabanı entegrasyon testini ayrı bir test veritabanında çalıştır. [API belgeleri](api/README.md) · [Veritabanı modeli](database/README.md)

## Lisans

Hallet’in kaynak kodu [MIT](LICENSE) lisanslıdır. Üçüncü taraf bağımlılıkları kendi lisanslarını taşır. Depodaki Poppins ve Motion bildirimleri [OFL](public/booking/fonts/OFL.txt) ve [MIT](frontend/motion-LICENSE.txt) dosyalarındadır.
