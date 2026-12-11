# Kivo: Discord'dan ilham alan gerçek zamanlı sohbet platformu

[![CI](https://github.com/JavaDeveloper09/kivo/actions/workflows/ci.yml/badge.svg)](https://github.com/JavaDeveloper09/kivo/actions/workflows/ci.yml)

🔗 **Canlı demo:** https://kivo-ghs1.onrender.com *(ücretsiz sunucu: ilk açılış ~1 dakika sürebilir)*

> Sunucular, yazı ve ses kanalları, anlık mesajlaşma, dosya paylaşımı ve özel mesajlar çalışıyor; canlıda yayında.

![Giriş](docs/giris.png)

## Teknolojiler
- **Frontend:** React 19, TypeScript, Vite, React Router
- **Backend:** Node.js, Express, Socket.IO (WebSocket), TypeScript, Zod
- **Veritabanı:** PostgreSQL (Neon) + Prisma ORM
- **Ses:** LiveKit (WebRTC)
- **Yayın:** Render (tek servis: Express hem API'yi hem derlenmiş React'i sunar)

## Özellikler (şu an)
- Sunucu oluşturma, davet linkiyle katılma, sunucudan ayrılma
- Yazı ve ses kanalları (kanal ekleme sadece kurucuda)
- Sesli sohbet (LiveKit): mikrofon/kulaklık kapatma, konuşan kişi göstergesi, ses kanalında kimlerin olduğunu herkes görür
- WebSocket ile anlık mesajlaşma, "yazıyor…" göstergesi, canlı çevrimiçi/çevrimdışı durumu
- Mesaj geçmişi ve sayfalama ("daha eski mesajları yükle")
- Mesaj düzenleme/silme (kurucu moderasyonu), "(düzenlendi)" etiketi, ↑ ile son mesajı düzenleme
- Resim/dosya gönderme: sürükle-bırak, panodan yapıştırma, tarayıcıda resim sıkıştırma (WebP), önizleme
- Özel mesajlar (DM): okunmamış sayacı, sadece ortak sunucudaki kişilere
- Bağlantı koparsa otomatik yeniden bağlanma ve kaçan mesajları yeniden yükleme
- Kayıt: e-posta, benzersiz kullanıcı adı, görünen ad, şifre + şifre tekrarı
- Kullanıcı adı **veya** e-posta ile giriş
- "Oturumu açık tut" (30 günlük kalıcı oturum ya da tarayıcı oturumu)
- Şifremi unuttum / şifre sıfırlama (tek kullanımlık, 30 dakika geçerli link)
- Şifre göster/gizle, alan bazlı hata mesajları, yüklenme durumu

## Güvenlik
- Şifreler **bcrypt** (12 round) ile hash'lenir, düz metin hiçbir yerde saklanmaz
- JWT, **httpOnly + SameSite** cookie'de tutulur (JavaScript erişemez → XSS ile çalınamaz)
- Girişte **rate limiting** (dakikada 5 deneme)
- Hatalı girişte kullanıcı adının mı şifrenin mi yanlış olduğu söylenmez, kullanıcı yoksa da sahte hash karşılaştırılır (zamanlama saldırısına karşı)
- Şifre sıfırlamada hangi e-postaların kayıtlı olduğu sızdırılmaz; token'ın veritabanında yalnızca SHA-256 hash'i tutulur
- WebSocket bağlantısı da aynı httpOnly cookie ile doğrulanır; sadece sunucu üyeleri o sunucunun mesajlarını görür ve yazabilir
- Mesaj gönderiminde spam koruması (5 saniyede en fazla 8 mesaj)
- Dosya türü uzantıdan değil içerikten ("sihirli baytlar") doğrulanır; indirmede `nosniff` ve `sandbox` başlıkları
- DM'ler sadece iki tarafa yayınlanır (WebSocket odaları kişiye özel)
- Doğrulama hem frontend'de (kullanıcı deneyimi için) hem backend'de (güvenlik için) yapılır

## Kurulum
```bash
# Backend
cd server
npm install
cp .env.example .env        # DATABASE_URL (Neon) ve JWT_SECRET'ı doldur
npx prisma migrate deploy   # tabloları oluşturur
npm run dev                 # http://localhost:4000

# Frontend (yeni terminal)
cd client
npm install
npm run dev                 # http://localhost:5173
```
Şifre sıfırlama e-postası henüz gerçekten gönderilmiyor; link backend terminaline yazılır.

## Testler
Backend'de **48 entegrasyon testi** var (Vitest): gerçek bir HTTP sunucusu ve gerçek PostgreSQL üzerinde kayıt/giriş, yetkiler, anlık mesajlaşma, dosya güvenliği, DM gizliliği ve sesli kanal durumu test edilir. GitHub Actions her push'ta frontend'i ve backend'i derleyip testleri çalıştırır.

```bash
cd server
# Ayrı, BOŞ bir test veritabanı kullan (testler tabloları temizler; canlı Neon adresi reddedilir)
export DATABASE_URL="postgresql://kullanici:sifre@localhost:5432/kivo_test"
npx prisma migrate deploy
npm test
```

## Yayına alma (Render + Neon)
1. **Neon**'da proje aç, *Connect* penceresinde **Connection pooling'i kapatıp** bağlantı adresini kopyala.
2. Render'da **New → Blueprint** ile bu depoyu seç. `render.yaml` servisi kendisi tanımlar.
3. Render'ın sorduğu `DATABASE_URL` ve `LIVEKIT_*` değerlerini gir. `JWT_SECRET`'ı Render kendisi üretir.
4. Her `git push` sonrası Render yeniden derler; veritabanı değişiklikleri `prisma migrate deploy` ile otomatik uygulanır.

## API
| Metot | Yol | Açıklama |
|---|---|---|
| POST | `/api/auth/register` | Kayıt |
| POST | `/api/auth/login` | Giriş (`identifier`, `password`, `remember`) |
| POST | `/api/auth/logout` | Çıkış |
| GET | `/api/auth/me` | Oturumdaki kullanıcı |
| POST | `/api/auth/forgot-password` | Sıfırlama linki iste |
| POST | `/api/auth/reset-password` | Yeni şifre belirle |
| GET | `/api/servers` | Üye olduğum sunucular |
| POST | `/api/servers` | Sunucu oluştur |
| GET | `/api/servers/:id` | Sunucu detayı (kanallar + üyeler) |
| POST | `/api/servers/:id/leave` | Sunucudan ayrıl |
| POST | `/api/servers/:id/channels` | Kanal oluştur (kurucu) |
| GET | `/api/invites/:code` | Davet önizlemesi |
| POST | `/api/invites/:code/join` | Davetle katıl |
| GET | `/api/channels/:id/messages?before=` | Mesaj geçmişi (50'şer) |

### WebSocket olayları
| Yön | Olay | Açıklama |
|---|---|---|
| İstemci → Sunucu | `message:send` | Mesaj gönder (onay döner) |
| İstemci → Sunucu | `typing` | "Yazıyor…" bildir |
| Sunucu → İstemci | `message:new`, `typing`, `presence`, `channel:created`, `member:joined`, `member:left` | Canlı güncellemeler |

## Yol haritası
- [x] Kimlik doğrulama
- [x] Sunucular ve davet linkleri
- [x] Metin kanalları + WebSocket ile anlık mesajlaşma
- [x] Çevrimiçi durumu, "yazıyor…" göstergesi
- [x] Dosya/resim gönderme
- [x] Mesaj düzenleme/silme
- [x] Özel mesajlar (DM)
- [x] Otomatik testler + CI
- [ ] Roller ve izinler
- [x] Sesli kanal (WebRTC, LiveKit)
