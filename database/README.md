# Hallet veritabanı

MariaDB 11.4 veya üzeri, InnoDB, TLS ve `utf8mb4` kullanın. Tüm şemayı sırayla uygulamak için kökteki [kurulum rehberini](../README.md#hızlı-kurulum) izleyin.

## Model

| Alan | Nereden başlanır? |
| --- | --- |
| İşletmeler ve erişim | `businesses` satılacak her bağımsız salonu, `branches` işletmenin şubelerini tutar. `users` giriş kimliği, `memberships` işletmedeki rol, `resources` takvime yazılabilen kişi veya fiziksel birimdir. Müşteri kartı işletmeye özeldir. Bir aile aynı telefonu kullanabilir. |
| Hizmet ve kapasite | `services` ortak katalog, `offerings` şubede sunulan süre ve fiyat, `offering_resources` uygun kaynak listesidir. `offering_capacity_rules` işlem başlangıcına göre hangi tür kaynaktan hangi aralıkta kaç tane gerektiğini tarif eder. Aynı ustanın iki şubedeki görevi tek kaynak kimliğini kullanır. |
| Çalışma saatleri | Haftalık şube ve kaynak aralıklarını şube yerel saatinde kesiştir. Haftanın ilk günü pazartesi = 0. Tarihe özel kayıt o günün haftalık planını değiştirir. İstisnanın alt saat kaydı yoksa gün kapalıdır. Gece vardiyasını iki yerel güne böl. |
| Rezervasyon | `appointments` ziyaret ve sürümü, `appointment_items` sıralı hizmetleri ve o anki fiyat/süre bilgisini, `appointment_item_resources` fiilî atamaları, `resource_occupancies` takvimde kapalı aralıkları tutar. Kapıdan gelen kişi isimsiz kaydedilebilir. |
| Müşteri işlemleri | `appointment_events` zaman ve durum geçmişi, `reminder_outbox` sürüme bağlı mesaj işleri, `appointment_manage_tokens` müşterinin yönetim bağlantısının özeti ve geçerlilik süresidir. `business_policy_versions` ve `appointment_policy_records` müşteriye hangi metnin gösterildiğini saklar. Yayımlanmış metin değiştiğinde yeni sürüm oluştur. |

## Randevu yazarken

1. Oturumdaki üyelikten veya salonun herkese açık bağlantısından işletmeyi belirle. Her okuma, rapor ve dışa aktarma sorgusunu bu kapsama al. Birleşik yabancı anahtarlar farklı işletmelere ait satırların bağlanmasını engeller. Hangi satırların okunabileceğini uygulamanın yetki denetimi belirler.
2. Haftalık saatleri, tarih istisnalarını, hizmetin o şubede aktif olduğunu, personel uygunluğunu ve kapasite gereksinimlerini kontrol et. Müşteri, hizmet ve kaynak aralıklarının birbiriyle tutarlılığını randevu servisi doğrular. Kaynak için ayrı bir hazırlık veya temizlik süresi gerekiyorsa meşguliyet aralığı müşteri randevusunun dışına taşabilir.
3. Tek InnoDB işlemi aç. Randevuyu, kalemleri, kaynak atamalarını, aktif meşguliyetleri, olay ve bildirim kayıtlarını birlikte yaz. Son müşteri onayını commit sonrasında ver. Birçok kaynak alınacaksa kimlik sırasına göre işlem yap. Kaynak aralığı veritabanında `WITHOUT OVERLAPS` ile korunur. Bu güvence için kullanılan her kaynağın `resource_occupancies` satırı olmalıdır.
4. Aynı salon ve istek anahtarının tekrarında kayıtlı istek özetiyle yeni içeriği karşılaştır. İçerik aynıysa önceki yanıtı döndür. Taşıma ve iptalde beklenen randevu sürümünü kontrol et, eski aktif aralıkları bırak, yeni aralık ve sürümlü olayları aynı işlemde yaz. Bir çakışmada işlemin tamamını geri al.
5. Bildirim çalışanı teslim öncesi sürümü, randevu durumunu, güncel alıcıyı ve işin sahipliğini kontrol etmeli. Gecikmiş işin eski saate mesaj göndermesini önle. Ödeme, pazarlama izni, bayi komisyonu, bekleme listesi ve abonelik paketleri eklenirse ilgili işletme/randevuya bağlanan yeni tablolarla geliştirilebilir.

## Kurulum ve doğrulama

Bu klasörde `npm ci` ile resmî MariaDB sürücüsünü kur. `DB_HOST`, `DB_NAME`, `DB_USER` ve `DB_PASSWORD` değerlerini çalıştıran işlemin ortamına sağla. Sürücü TLS kullanır. Oturum saat dilimi UTC'dir. Başka bir MySQL sunucusuna geçerken MariaDB'ye özgü dönem indeksinin eşdeğerini ayrıca tasarla.

Yerel makinede VPN rotası MySQL bağlantısını engelliyorsa `.env.local` içinde `DB_LOCAL_INTERFACE=Wi-Fi` gibi bir ağ arayüzü adı kullan. Yalnızca MySQL soketi bu arayüzün güncel IPv4 adresine bağlanır. cPanel ortamında bu değişkene gerek yoktur.

| Komut | Etki |
| --- | --- |
| `npm run status` | Sunucuyu, mevcut tablo adlarını, kayıtlı ve bekleyen adımları gösterir. |
| `npm run migrate` | Aynı veritabanı için kurulum kilidi alır. Mevcut adlarla çakışma olup olmadığını denetler. Sıradaki tabloları oluşturur ve her başarılı adımdan sonra SQL özetini kaydeder. |
| `npm run verify` | Rastgele adlandırılmış örnek işletmeyle iki bağlantıda davranış testi yapar ve deneme satırlarını temizler. Çalışma için veri yazma yetkisi gerekir. |

MariaDB'de DDL örtük commit yapar. Bağlantı tablo oluşturulduktan sonra ve kurulum kaydı yazılmadan önce koparsa araç aynı adlı kayıtsız tabloyu görünce durur. Böyle bir durumda `SHOW CREATE TABLE` ile tanımı ilgili SQL adımıyla karşılaştırarak kayıt ve şemayı uzlaştır. Kontrol aracı kayıtlı SQL dosyasının özetini ve tablonun varlığını doğrular. Sunucuda sonradan elle değiştirilen her sütunu yakalayan bir şema karşılaştırıcısı değildir. Uygulanmış SQL dosyalarını koru. Mevcut tabloları değiştirecek sonraki sürüm için ayrı, sıralı bir ALTER migration'ı ve buna uygun çalıştırıcı adımı ekle.

## Özel alan adlarının yayına alınması

İşletmeler yayın altyapısı kurulmadan alan adı ekleyip TXT kaydıyla sahipliğini doğrulayabilir. A kaydı, HTTPS kontrolü ve özel adresin yayına alınması için aşağıdaki ayarlar gerekir.

1. `043_custom_domains.sql` adımını uygulayın. Hallet uygulamasına `HALLET_DOMAIN_ORIGIN=https://randevu.example.com` ve `HALLET_DOMAIN_IPV4` olarak Hallet'e ulaşan web sunucusunun veya HTTPS giriş noktasının genel IPv4 adresini verin. Hesap ve panel için başka Hallet adresleri de kullanılıyorsa bunları `HALLET_DOMAIN_PLATFORM_HOSTS` değişkenine virgülle ayırarak ekleyin.
2. Alan adından gelen HTTPS isteklerini aynı Hallet Node.js uygulamasına iletin. İşletmenin alan adı `Host` başlığında korunmalı. Tek işletmeli cPanel pilotunda alan adını cPanel'de ekleyin, Hallet uygulamasına yöneltin ve AutoSSL'yi çalıştırın. Paylaşımlı hosting planındaki ek alan adı hakları geçerlidir. [cPanel alan adı ve AutoSSL belgeleri](https://docs.cpanel.net/cpanel/domains/domains/create-a-new-domain/132/)
3. İşletme panelindeki DNS kayıtlarını ekleyin. `TXT` kaydı alan adı sahipliğini doğrular. `A` kaydı trafiği Hallet'e getirir. Bu kurulum IPv4 kullanır. Aynı adreste başka bir `A` veya `AAAA` hedefi varsa doğru yönlendirme doğrulanmaz.
4. **DNS ve HTTPS'yi kontrol et** işlemi alan adı ile eşleşen geçerli bir sertifikayı ve yanıtın Hallet uygulamasına ulaştığını sınar. Gerçek DNS ve HTTPS kontrolü geçtiğinde işletmenin alan adında randevu ekranı açılır. Hallet bağlantısı da kullanılabilir. Alan adı değişikliklerinden sonra panelden tekrar kontrol çalıştırın.

Çok sayıda alan adı için Caddy gibi isteğe bağlı HTTPS sağlayan bir giriş noktası yapılandırılabilir. Caddy'nin `ask` adresi, erişilebilir Hallet sunucusundaki `/_edge/custom-domain?key=<kenar-anahtarı>` yoludur. Caddy, `domain` parametresini ekler. Hallet yalnızca DNS sahipliği ve yönü doğrulanan bir işletme için başarı döndürür. `HALLET_DOMAIN_EDGE_KEY` en az 32 karakterlik, yalnızca sunucu süreçlerinin bildiği bir anahtardır. Caddy'nin ters vekili işletme `Host` başlığını korumalı. [Caddy otomatik HTTPS ve on-demand TLS](https://caddyserver.com/docs/automatic-https#on-demand-tls) · [Ters vekil belgeleri](https://caddyserver.com/docs/caddyfile/directives/reverse_proxy)
