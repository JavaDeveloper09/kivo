// Testlerden önce çalışır: uygulamanın ihtiyaç duyduğu ayarları test değerleriyle doldur.
// DATABASE_URL dışarıdan gelir (CI'da GitHub Actions'taki PostgreSQL, yerelde ayrı bir test veritabanı).
// UYARI: Testler veritabanını temizler, ASLA canlı (Neon) veritabanının adresiyle çalıştırma.
process.env.NODE_ENV = "test";
process.env.JWT_SECRET ||= "test-secret";
process.env.CLIENT_URL ||= "http://localhost:5173";
process.env.LIVEKIT_URL ||= "wss://test.livekit.cloud";
process.env.LIVEKIT_API_KEY ||= "APItestkey";
process.env.LIVEKIT_API_SECRET ||= "test-secret-test-secret-test-secret-123";

if (!process.env.DATABASE_URL) throw new Error("Testler için DATABASE_URL gerekli (test veritabanı).");
if (process.env.DATABASE_URL.includes("neon.tech") && !process.env.ALLOW_NEON_TESTS)
  throw new Error("Testler veritabanını siler: canlı Neon veritabanında çalıştırılmaz. Ayrı bir test veritabanı kullan.");
