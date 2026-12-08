# Hallet randevu API’si

Node.js sunucusunun giriş dosyası proje kökündeki `app.cjs`. Yerel sunucuyu veya cPanel Node.js uygulamasını aynı dosyayla başlat. Müşteri ekranı ve JSON API aynı adresten sunulur. `/` Hallet ana sayfası, `/salonlar` işletme listesi, `/s/{slug}` işletmenin randevu ekranıdır. Müşteri bir şubede tek hizmet ve isteğe bağlı çalışan seçebilir. API yanıtlarında kimlikler ondalık metindir.

## Çalıştırma

Proje kökünde `npm ci` çalıştır. Node.js 20 veya üzeri gerekir. `DB_HOST`, `DB_NAME`, `DB_USER`, `DB_PASSWORD`, `HALLET_API_SECRET` değerlerini süreç ortamında tanımla. Sonuncusu için en az 32 rastgele bayt üret ve kalıcı tut. Bu sır değişirse açık personel oturumları geçersiz olur ve eski oluşturma istekleri aynı müşteri anahtarını yeniden üretemez. Müşterinin elindeki geçerli anahtar kendi süresi boyunca kullanılabilir. Port `PORT` değişkeninden okunur. `npm start` ile başlat. Dışarıya sunarken HTTPS kullan.

Mevcut ve aktif bir salon için yeni bir sahip hesabını operatör oluşturabilir. `HALLET_OWNER_PASSWORD` değerini yalnızca komutun ortamına verip `node api/create-owner.cjs SALON-ADRESI EPOSTA` çalıştır. E-posta mevcutsa işlem geri alınır.

Yeni işletmeler ana sayfadaki paket kartlarından `/isletme-kayit?plan=starter&period=monthly` benzeri bir adresi açabilir. Akış için `014_business_signup.sql` migration'ını ve mevcut SMTP ortam ayarlarını kullan. E-posta kodu işletme kaydına özeldir. Doğrulama sonrası işletme, sahibin hesabı, şubeler ve seçilen dönem fiyatı birlikte kaydedilir. Tutar kuruş cinsinden saklanır. Paket seçimi kurulum içindir. Tahsilat ve otomatik yenileme bu akışın dışında kalır.

İşletme panelindeki Abonelik ve bayilik görünümü için `015_business_subscription_periods.sql` migration'ını uygula. Yetkili operatör doğrulanmış bir dönemi `node api/set-business-period.cjs SLUG starter|multi monthly|yearly YYYY-AA-GG` ile kaydedebilir. Başlangıç günü dahildir, hesaplanan bitiş günü yeni dönemin ilk olası günüdür. Paket seçimi tek başına dönem oluşturmaz. Rozetler, işletmenin Hallet’teki oluşturulma tarihinden itibaren tamamlanan takvim aylarına göre hesaplanır.

Özel rozetler için `017_special_badges.sql` migration'ını uygula. Canlı abonelik açılışı kesinleştiğinde `node api/manage-special-badges.cjs launch YYYY-AA-GG` ile tarihi bir kez sabitle. İstanbul tarihine göre bitiş, başlangıçtan sonraki beşinci takvim ayının karşılık gelen günüdür ve o gün pencereye dahil değildir. Bu pencere içinde başlayan ve kapanıştan önce kaydedilen doğrulanmış abonelikler Erken Destekçi kazanır. Pilot katılımı ve geri bildirimi onaylandığında `node api/manage-special-badges.cjs pilot SLUG` çalıştır. İşletme panelinde süresi biten onaylı randevu tamamlandığında başarı rozetleri otomatik kontrol edilir. Yüz Randevu çevrimiçi kayıtları, Geri Dönen Müşteriler işletmenin müşteri kartlarını sayar.

Arayüz değişikliklerini paketlemek için `npm run build:frontend` çalıştır. Derleme müşteri stilini ve ortak Motion paketini `public` altına yazar. Node.js bu dosyaları yerel olarak sunar. Müşteri ekranı ve iki panel geçişleri `public/ui/transitions.js` ve `public/ui/transitions.css` üzerinden paylaşır.

## Hallet Yönetim yetkileri

`033_platform_operators.sql` şemasını uyguladıktan sonra ana yönetici **Yönetici yetkileri** ekranından Gmail ile giriş yapan yeni yöneticiler ekleyebilir. Bir menü için görüntüleme veya düzenleme izni verilebilir. Yönetici ekleme ve yetki değiştirme ana hesapta kalır. Yeni yönetici, eklenen Gmail ile `/hallet-admin` adresinde Google ile giriş yapar. İlk giriş hesabı doğrulanmış Google kimliğine bağlar. Erişim geri alındığında platform oturumları silinir. Yeniden açılan hesap tekrar Google ile giriş yapar.

## Personel hesabı açma

Operatör, aktif bir salonda mevcut bir çalışan kaynağına personel hesabı bağlayabilir. Proje kökünde veritabanı ortamı hazırken uygun kaynakları listele. Liste, hesabı bulunmayan aktif çalışanların kaynak kimliklerini ve görünen adlarını içerir.

```sh
node api/create-staff.cjs SALON-ADRESI --list
```

Çalışanın gerçek e-posta adresini ve listedeki kaynak kimliğini kullan. 12–256 karakterlik parolayı yalnızca komutun süreç ortamına `HALLET_STAFF_PASSWORD` olarak ver.

```sh
node api/create-staff.cjs SALON-ADRESI KAYNAK-KIMLIGI EPOSTA
```

Komut, yeni hesabı ve `staff` üyeliğini oluşturur ve üyeliği seçilen kaynağa tek veritabanı işleminde bağlar. E-posta zaten bir hesaba kayıtlıysa veya kaynak daha önce bir üyeliğe bağlanmışsa işlem durur. Aynı kaynak birden fazla şubede çalışıyorsa hesap bir kez açılır. Çalışan ajandasında o kaynağa atanmış randevu hizmetlerini görür.

### Kişisel profil ve Google girişi

Önce `node database/migrate.cjs --apply` ile 009 şemasını uygula. Personel ve işletme yönetimi ekranları aynı kişisel profil uçlarını kullanır. `GET /api/v1/staff/account` kişisel adı, birincil e-postayı, bağlı Gmail’i ve fotoğrafı gösterir. `PUT` kişisel adı ve varsa 256 × 256 PNG fotoğrafı günceller. Kuaförün işletme kataloğundaki adı ayrı saklanır.

Oturumu açık kullanıcı `POST /api/v1/staff/google-email` ile Gmail adresine kod ister ve `POST /api/v1/staff/google-email/verify` ile doğrular. Nodemailer gönderimi için `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS` gerekir. 465 numaralı TLS portunda `SMTP_SECURE=true` kullan. Kodu 10 dakika içinde gir.

Google Cloud’da **Web application** türünde bir OAuth istemcisi kullan. Uygulama ortamında `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` ve `GOOGLE_REDIRECT_URI` değerlerini tanımla. Her ortamın callback adresi Google Cloud kaydıyla eşleşmeli.

| Ortam | JavaScript origin | Redirect URI |
| --- | --- | --- |
| Yerel | `http://127.0.0.1:4387` | `http://127.0.0.1:4387/api/v1/staff/google/callback` |
| Yerel | `http://localhost:4387` | `http://localhost:4387/api/v1/staff/google/callback` |
| cPanel | `https://randevu.example.com` | `https://randevu.example.com/api/v1/staff/google/callback` |

Yerel önizleme loopback adresine bağlıysa Node.js 20.12 ve üzerinde Git dışında kalan `.env.local` dosyasını okuyabilir. cPanel’de değerleri Node.js uygulamasının ortam değişkenlerine ekle ve **Restart** ile yeniden başlat. HTTPS yönlendirmesinde isteğin özgün `Host` değeri Node.js’e aktarılmalı. Google Cloud uygulaması **Testing** durumundaysa giriş yapacak Gmail’leri **Test users** listesine ekle.

## İşletme sahibi paneli

`/isletme/{slug}` işletme sahibinin giriş ekranını açar. Panel, işletmenin şubelerini birlikte veya ayrı ayrı gösterir. Kuaförleri şubelere, hizmetleri şubedeki kuaförlere atayabilirsin. Süre ve fiyat her hizmet için şubeye özel kaydedilir. Haftalık saatler, tarihe özel çalışma saatleri ve kuaförün izinleri birlikte uygulanır.

Panel istekleri `/api/v1/owner` altında bulunur. İlk erişim işletme sahibi hesabıyla veya operatörün tanımladığı ilk yöneticiyle açılır. Yönetici, Ekip bölümünden mevcut personel hesaplarına erişim verebilir ve geri alabilir. Personelin kuaför panelindeki ajandası kendi randevularıyla sınırlı kalır.

| Yöntem ve yol | İşlem |
| --- | --- |
| GET `/overview` | İşletmenin şubelerini, kuaförlerini ve hizmetlerini döndürür. |
| GET `/agenda` | `from` ve `to` tarih aralığında işletmenin randevularını gösterir. `branchId` ile tek şubeye filtrelenebilir. Şube ile birlikte yerel `date` ve `days` (1–7) gönderilirse `staffBlocks: [{staffId, blocks}]` eklenir. Her blok `startsAt`, `endsAt` ve `reason` (`day_off`, `off_shift`, `branch_closed`, `time_off`) içerir. |
| GET `/calendar-slots` | `branchId`, `offeringId`, yerel `date` ve `days` (1–7) ile seçili hizmetin başlangıç saatlerini verir. `staffId` gönderilirse `{timeZone, slots}` döner. Gönderilmezse hizmeti verebilen aktif kuaförler için `{timeZone, slotGroups: [{staffId, slots}]}` döner. |
| PUT `/staff` | `name`, `active`, `branchIds` ile kuaför oluşturur veya `id` gönderildiğinde düzenler. |
| PUT `/services` | `name`, `active`, şubeye özel `offers` ile hizmet oluşturur veya `id` gönderildiğinde düzenler. |
| GET ve PUT `/hours` | `branchId` ile şube haftasını okur veya `hours` aralıklarını kaydeder. |
| PUT `/admins` | `membershipId` ve `admin` ile personelin işletme paneli yetkisini verir veya geri alır. |
| GET `/booking-slots` | Yeni randevu için `branchId`, `offeringId`, `staffId` ve yerel `date` ile müsaitliği verir. Taşıma için `appointmentId`, `staffId` ve `date` alır. |
| GET `/move-slots` | `appointmentId`, güncel `version`, şubenin yerel `date` değeri ve `days` (1–9) ile kayıtlı hizmetin taşıma seçeneklerini verir. Yanıtta `timeZone`, `durationMinutes`, `currentStaffId` ve kuaför başına `slotGroups: [{staffId, slots, busyStarts}]` bulunur. `busyStarts` başka randevularla çakışan başlangıçları içerir. |
| POST `/bookings` | Salon adına telefon randevusu oluşturur. Müşteri randevusu ile aynı alanları ve `Idempotency-Key` başlığını alır. Yönetim bağlantısı için `manageToken` döner. |
| PATCH ve DELETE `/bookings` | `appointmentId` ve güncel `version` ile taşır veya iptal eder. Taşıma `startsAt` ve `staffId` ile aynı şubedeki müsait bir saate yapılır. İşlemler ajandaya ve randevu geçmişine yansır. |
| PUT `/profile` | İşletmenin `name`, `phone` ve `address` alanlarını günceller. |
| PUT ve DELETE `/logo` | 512 × 512 piksel kırpılmış PNG logosunu kaydeder veya işletmenin varsayılan görseline döner. PNG gövdesi en fazla 2 MiB olabilir. |
| PUT ve DELETE `/cover` | 960 × 720 piksel kırpılmış PNG kapağını kaydeder veya kaldırır. PNG gövdesi en fazla 3 MiB olabilir. Kapak kaldırıldığında müşteri kartı logo görünümüne döner. |
| PUT `/card` | `mode` alanı `logo` veya `cover` olarak kaydedilir. Kapak seçimi için işletmenin yüklenmiş bir kapağı olmalıdır. |
| PUT `/branch` | `branchId` ile seçilen şubenin `name` ve `address` alanlarını günceller. |
| GET ve PUT `/schedule` | `branchId` ve `resourceId` ile personel vardiyasını açar veya `hours` aralıklarını kaydeder. PUT isteğinde `date` varsa saatler o güne özeldir. |
| POST ve DELETE `/schedule` | Seçilen şube ve personele `date` ile tam gün izin ekler veya kaldırır. DELETE isteğinde `kind: "shift"` tarihe özel vardiyayı kaldırır. |

`node api/owner-check.cjs` geçici işletmelerle şube ve rol kapsamını, yönetim değişikliklerini ve müşteri müsaitliğini doğrular.

Rezervasyon müsaitliği için şube ve kaynak çalışma saatleri, aktif hizmet teklifi ve uygun kaynak eşleşmesi gerekir.

## Uçlar

Tüm yolların başı `/api/v1`. Yazma isteklerinde `Content-Type: application/json` kullan.

| Yöntem ve yol | Girdi ve davranış |
| --- | --- |
| GET `/salons` | İsme ve ardından adrese göre sıralanmış aktif işletmeleri `{"salons":[{"name":"Örnek Salon","slug":"ornek-salon"}]}` biçiminde verir. |
| GET `/salons/{slug}` | Salonun aktif şubelerini, tekliflerini, fiyat/sürelerini ve seçilebilir çalışanlarını döndürür. Her şubede `timeZone`, `bookingHorizonDays` ve müşteri işlemleri için geçerli `appointmentPolicy` bulunur. |
| GET `/salons/{slug}/availability` | `branchId`, `offeringId`, şubenin yerel `date=YYYY-MM-DD` tarihi ve isteğe bağlı `staffId`. Sonuçta `timeZone` ve ISO UTC başlangıç/bitiş çiftlerinden oluşan `slots` listesi vardır. |
| POST `/salons/{slug}/bookings` | Aşağıdaki gövde ve `Idempotency-Key` başlığı. İsteğe bağlı `appointmentPolicy` alanı müşteriye gösterilen şube kurallarını taşır. Kurallar değişmişse yeni kayıt yapılmadan `409`, `APPOINTMENT_POLICY_CHANGED` ve güncel `appointmentPolicy` döner. Başarılı kayıt `201` ile randevuyu, `version` ve `manageToken` değerlerini döndürür. |
| GET `/me/booking` | Müşterinin Bearer anahtarına bağlı randevunun güncel durumunu ve sürümünü verir. |
| GET `/me/booking/availability` | Aynı anahtar ve yerel `date` ile taşınabilecek saatleri listeler. Eski randevunun tuttuğu süre serbest sayılır. Varsayılan mevcut ustadır, `staffId` ile başka uygun usta seçilebilir. |
| PATCH `/me/booking` | Aynı anahtar ile `{"version":1,"startsAt":"2026-12-15T11:00:00+03:00"}`. İsteğe bağlı `staffId`. Saat değişince eski yer açılır. Dolu saate taşıma başarısız olursa eski yer korunur. İlk teklifin fiyatı korunur. |
| DELETE `/me/booking` | Aynı anahtar ile `{"version":2}`. Başarıda `status: cancelled` ve yeni sürüm döner. |
| GET ve PUT `/owner/appointment-policy` | Yönetim yetkisi gerekir. PUT gövdesi `{"cancelNoticeMinutes":60,"changeNoticeMinutes":5}`. `null` ilgili müşteri işlemini kapatır, `0` başlangıç saatine kadar işlem yapılmasını sağlar. Ayarlar işletmenin tüm şubelerinde geçerlidir. |
| POST `/staff/login` | `{"slug":"ornek-salon","email":"sahip@example.com","password":"…"}`. Başarılı yanıtta sekiz saat geçerli `accessToken` bulunur. |
| GET `/staff/agenda` | Personel Bearer oturumu ve saat dilimli ISO `from`, `to` sınırları gerekir. En fazla 31 gün. Ajanda hizmet satırlarını, durum, müşteri, atanan çalışan ve şube bilgileriyle verir. İptal edilenler durumlarıyla görünür. |
| GET `/staff/schedule` | Çalışanın aktif görev yerlerini listeler. `branchId` ve `resourceId` birlikte gönderilirse haftalık aralıkları ve izin tarihlerini de döndürür. |

Oluşturma, okuma, taşıma ve iptal yanıtlarında `businessSlug`, `businessName`, `branchName`, `address` ve `timeZone` bulunur. `staffId` ve `staffName` atanan ilk çalışanı gösterir, atama yoksa ikisi de `null` olur. `durationMinutes`, `priceMode`, `priceNote`, `price` ve `currency` rezervasyon sırasındaki hizmet koşullarını yansıtır. `appointmentPolicy` geçerli süreleri, `appointmentDeadlines.cancelAt` ve `appointmentDeadlines.changeAt` ise ISO UTC son işlem zamanlarını gösterir. Çevrimiçi kapalı işlem için son zaman `null` olur. `canChange` ve `canCancel` randevuda o anda kullanılabilen işlemleri gösterir. Sunucu taşıma saatlerini listelerken ve müşteri işlemlerini kaydederken güncel koşulları kontrol eder.

Örnek oluşturma gövdesi (kimlik ve saatleri katalog/müsaitlik yanıtından al):

```json
{
  "branchId": "1",
  "offeringId": "8",
  "staffId": "3",
  "startsAt": "2026-12-15T10:00:00+03:00",
  "customer": {"name":"Örnek Müşteri","phone":"+905550000000"}
}
```

Her yeni oluşturma isteğinde 32 kriptografik rastgele baytı dolgusuz base64url ile kodlayarak `Idempotency-Key` üret. Node.js örneği `randomBytes(32).toString('base64url')`. Bağlantı koparsa aynı anahtar ve aynı içerikle tekrar dene. Bu anahtar ve `manageToken` gizli tutulmalı. Yönetim ve personel isteklerinde `Authorization: Bearer <anahtar>` kullan. Müşteri bağlantısı tasarlanırken anahtar URL fragment’ından okunabilir ve HTTP başlığına aktarılabilir. Sunucuya gelen URL'lere ve günlük kayıtlarına ekleme. Müşteri anahtarı randevu bitişinden bir gün sonra geçersiz olur.

Salon sahibi, yönetici ve resepsiyon görevlisi kendi işletmesinin ajandasını görür. Personel hesabı, kendi aktif kaynağına atanmış hizmetleri görür. Üyelik ve parola kaydı her ajanda isteğinde kontrol edilir. Salon kapsamı sunucuda oturumdan belirlenir.

Geçersiz girdi `400`, geçersiz personel oturumu `401`, bilinmeyen müşteri anahtarı `404`, dolan saat veya eski sürüm `409` döndürür. Çakışmada güncel randevuyu ve müsait saatleri yeniden oku. Tarih değişikliğinde aynı hizmet korunur. Katalogdaki işlem veya hazırlık süresi değişmişse müşteri salonla iletişime yönlendirilir.

## Telefon doğrulaması ve randevu bildirimleri

012 ve 013 SQL migration dosyalarını uygulayın. SMS doğrulaması ve WhatsApp gönderimi varsayılan olarak kapalıdır. Node.js ortamındaki `HALLET_PHONE_VERIFICATION_PROVIDER` ve `HALLET_WHATSAPP_PROVIDER` değerleri kanalları ayrı açar. `off` kanalı kapatır. `twilio` deneme sağlayıcısını seçer. Sağlayıcı anahtarlarını sunucu ortamında saklayın.

| Amaç | Ortam değişkenleri |
| --- | --- |
| SMS kodu | `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_VERIFY_SERVICE_SID` |
| WhatsApp gönderici | `TWILIO_WHATSAPP_FROM` (ör. `whatsapp:+1…`), `TWILIO_WHATSAPP_MODE` |
| WhatsApp şablonları | `TWILIO_WHATSAPP_CONFIRMATION_CONTENT_SID`, `TWILIO_WHATSAPP_REMINDER_DAY_CONTENT_SID`, `TWILIO_WHATSAPP_REMINDER_HOUR_CONTENT_SID` |
| Sınırlı pilot | `HALLET_PHONE_VERIFICATION_PILOT_PHONES` ve `HALLET_WHATSAPP_PILOT_PHONES` (virgülle ayrılmış +905… numaraları) |
| WhatsApp Sandbox | `TWILIO_WHATSAPP_MODE=sandbox`, `TWILIO_WHATSAPP_SANDBOX_CONTENT_SID` ve dolu WhatsApp pilot numara listesi |

Telefon kodu müşterinin profiline veya o salon ve randevu isteğine bağlıdır. Doğrulanmış profil numarası değişmedikçe müşteri yeniden kod girmez. Misafir randevu kaydı sırasında müsaitlik yeniden kontrol edilir. WhatsApp onayı ve hatırlatmaları için müşteriden ayrıca izin alınır.

WhatsApp gönderimi ayrı çalışanla yürütülür. cPanel Cron Jobs üzerinden proje dizinindeki `node api/notification-worker.cjs` komutunu düzenli aralıkla çalıştırın. Cron aynı veritabanı ve sağlayıcı ortam ayarlarını kullanmalıdır. Bir dakikalık aralık onay mesajının olağan gecikmesini yaklaşık bir dakikayla sınırlar. Taşınan ve iptal edilen randevuların eski hatırlatmaları gönderilmeden kontrol edilir.

## Telegram işletme bildirimleri

Telegram için BotFather’da Hallet’e ayrılmış bir bot oluşturun. Tokenı uygulama ve cron ortamında `HALLET_TELEGRAM_BOT_TOKEN` olarak tanımlayın. Her iki Node sürecini `TZ=Etc/UTC` ile başlatın. MariaDB tarih alanları UTC saklanır, şube saatleri alıcının özetinde ilgili şubenin saat dilimine çevrilir. Veritabanı şema adımları uygulandıktan sonra mevcut `node api/notification-worker.cjs` cron komutunu her dakika aynı `HALLET_INTEGRATION_SCOPE` ile çalıştırın. Geliştirme ve üretim ortamları ayrı Telegram botları kullanmalıdır. Hallet, Telegram güncellemelerini cron üzerinden `getUpdates` ile alır. [Telegram Bot API](https://core.telegram.org/bots/api#getupdates)

Hallet Yönetim → Entegrasyonlar → Telegram kartında bağlantıyı test edip entegrasyonu açın. İşletme, Telegram sekmesinden kendi bildirimlerini açar ve mesaj türlerini seçer. Yönetici ve personel, kendi panelinden geçici bağlantıyı açıp Telegram’da **Başlat** düğmesine basar. Bir sonraki cron çalışmasından sonra panelden bağlantı durumu yenilenebilir. Bağlantı panelden veya botta `/stop` komutuyla kapatılabilir.

İşletme ve platform aynı mesaj türüne izin verdiğinde randevu bildirimi ve bir saat kala hatırlatma gönderilir. Şube açılışında önceden alınmış randevusu bulunan alıcılara, kapanışta ise bağlı alıcılara gün özeti gider. Saatler şubenin takviminden hesaplanır. Personel kendi randevularını, tam yetkili yöneticiler şube toplamlarını görür.

Hallet Yönetim’deki Sistem Durumu bu komutun son başlangıç, bitiş ve başarı zamanını, WhatsApp ve destek e-postası aşamalarıyla birlikte gösterir. Entegrasyon kapalıysa aşama atlandı olarak kaydedilir. Kayıtlar komut güncel sürümle çalışınca oluşur. Veritabanı erişilemezse o çalıştırma kaydı yazılamaz.

Hallet Yönetim'deki Bildirimler sayfası SMS ve e-posta doğrulama gönderimlerinin sonucunu ve WhatsApp kuyruğunu gösterir. Doğrulama geçmişi şema kurulunca başlar ve maskelenmiş alıcı bilgisi kullanır. Teslim bilgisi olmayan sağlayıcılarda durum sağlayıcı kabulünü gösterir. Başarısız ve geçerliliği süren WhatsApp bildirimleri panelden aynı kuyruğa alınabilir. Doğrulama kodlarının yeniden istenmesi kendi kayıt veya hesap ekranında yapılır.

Hallet Yönetim'deki Entegrasyonlar sayfasında SMS, WhatsApp, SMTP ve Google girişini ayrı ayrı açıp kapatabilirsin. Sunucu ortamındaki sağlayıcı anahtarları panelde gösterilmez. Entegrasyon ilk kez yönetilene kadar mevcut ortam ayarı kullanılır. Yerel ve yayın ortamları aynı veritabanını kullanıyorsa uygulama ile cron sürecine aynı `HALLET_INTEGRATION_SCOPE` değerini, her ortama farklı değer ver. Varsayılan kapsam yerelde `local`, yayın ortamında `production` olur. Kuyruk işleyicisi durumu her yeni gönderimden önce kontrol eder. Bağlantı testleri mesaj göndermez. Google testi sağlayıcıya erişimi ve mevcut callback biçimini kontrol eder. OAuth istemcisi, gizli anahtar ve Google Cloud'daki kayıtlar gerçek giriş sırasında doğrulanır.

Her ortam yalnızca kendi WhatsApp ve destek e-postası kuyruğunu işler. Daha önce oluşturulmuş kuyruk kayıtları `production` kapsamındadır. WhatsApp kapalıyken yeni randevu bildirimleri kuyruğa eklenmez. Kuyrukta bekleyen işler provider yeniden açıldığında kendi geçerlilik ve alıcı kontrollerinden geçer.

### Destek yanıtı e-postaları

Hallet Yönetim'den işletmeye yanıt verildiğinde destek mesajı ve gönderim kaydı birlikte saklanır. Bildirim `SMTP_USER` adresinden gönderilir ve alıcıyı işletme panelindeki talebe yönlendirir. Konuşma panelde oturum açılarak okunur. Geçici ve kesinleşmiş SMTP retlerini aynı `node api/notification-worker.cjs` cron komutu yeniden dener. Destek e-posta kuyruğu WhatsApp ayarından bağımsız çalışır. Yönetimdeki gönderildi durumu SMTP sunucusunun kabulünü gösterir.

### WhatsApp şablon taslakları

Meta onayına Utility kategorisinde gönderilecek şablonlarda `{{1}}` işletme, `{{2}}` şube, `{{3}}` hizmet, `{{4}}` şubenin yerel saatiyle tarih ve saat, `{{5}}` personel bilgisidir. Deneme hesabında Twilio’nun hazır Sandbox şablonu kullanılır.

**Onay**

> ✅ *Randevun hazır!*
>
> 📍 {{1}} · {{2}}<br>
> ✂️ {{3}} · {{5}}<br>
> 🗓️ {{4}}
>
> Planın değişirse randevunu Hallet’ten yönetebilirsin.

**24 saat önce**

> 🗓️ *Randevuna bir gün kaldı*
>
> {{1}} · {{2}} seni bekliyor.<br>
> 🕒 {{4}}<br>
> ✂️ {{3}} · {{5}}
>
> Bir değişiklik olursa randevunu Hallet’ten yönetebilirsin.

**1 saat önce**

> ⏰ *Bir saat sonra görüşürüz!*
>
> 📍 {{1}} · {{2}}<br>
> 🕒 {{4}}<br>
> ✂️ {{3}} · {{5}}
>
> Randevu bilgilerin Hallet’te.

## Yeniden randevu e-postası

`060_customer_return_reminders.sql` şemasını uygulayın. Müşteriler **Hesabım → İletişim** bölümünde e-postayı açabilir veya kapatabilir. Kayıtlı hesaba bağlı, ortamı belli ve tamamlanan bir randevu için e-posta randevu bitiminden 21 gün sonra sıraya alınır. İlk kuyruk kaydı için 24 saatlik bir aralık kullanılır. Mevcut `notification-worker.cjs` cron görevi ve SMTP ayarları kullanılır. Yerel bağlantılar için uygulama ve cron aynı `PORT` ve entegrasyon ortamını kullanmalıdır.

Müşteri aynı işletmede aynı hizmet için daha sonra tekrar geldiyse hatırlatma gönderilmez. Sonraki randevu beklemede veya onaylı olduğu sürece iş beş dakikada bir tekrar değerlendirilir. İptal ya da gelmeme kaydı, 21. gün geçmiş olsa da hatırlatmayı yeniden değerlendirmeye açar. İlk tarama aksadıysa ilk kuyruk aralığında mevcut olan sonraki randevunun son 24 saatte iptal edilmesi veya gelinmedi olarak işaretlenmesi de hatırlatmayı sıraya alabilir.

## Testler

`node api/customer-ui-check.cjs` geçici bir salon oluşturur ve iki bağımsız Chromium sürecinde randevu oluşturma, taşıma, iptal ve kapasitenin serbest kalmasını denetler. Playwright farklı bir konuma kuruluysa `PLAYWRIGHT_MODULE`, Chromium yürütülebilir dosyasını seçmek için `PLAYWRIGHT_CHROMIUM_EXECUTABLE` kullanılabilir. Test, kendine ait verileri sonunda temizler.

`npm test` yerel girdi ve parola testlerini çalıştırır. `npm run test:db` dört veritabanı değişkenini kullanır, rastgele adlandırılmış iki test salonu oluşturur, HTTP üzerinden senaryoları yürütür ve kendi kayıtlarını temizler. API'yi internete dağıtma veya gerçek salon hesabı açma işlemleri bu testin parçası değildir.
