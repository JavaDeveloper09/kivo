import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    setupFiles: ["tests/setup.ts"],
    // Tüm test dosyaları aynı test veritabanını kullanıp başta temizlediği için sırayla çalışır
    fileParallelism: false,
    testTimeout: 20_000,
    hookTimeout: 30_000,
  },
});
