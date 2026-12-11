import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { startApp } from "./helpers.js";

let app: Awaited<ReturnType<typeof startApp>>;
beforeAll(async () => (app = await startApp()));
afterAll(() => app.close());

describe("kayıt", () => {
  it("geçerli bilgilerle hesap açar ve oturum çerezi verir", async () => {
    const r = await app.api(null, "POST", "/auth/register", { email: "Ali@Test.com", username: "Ali_42", password: "sifre1234" });
    expect(r.status).toBe(201);
    expect(r.data.user).toMatchObject({ username: "ali_42", email: "ali@test.com", displayName: "ali_42" });
    expect(r.data.user).not.toHaveProperty("passwordHash"); // şifre özeti asla dışarı verilmez
    expect(r.setCookie).toMatch(/token=.*HttpOnly/i);
  });

  it.each([
    [{ email: "a@b.com", username: "ab", password: "sifre1234" }, "username"],
    [{ email: "a@b.com", username: "geçersiz ad", password: "sifre1234" }, "username"],
    [{ email: "eposta-degil", username: "ahmet", password: "sifre1234" }, "email"],
    [{ email: "a@b.com", username: "ahmet", password: "kisa1" }, "password"],
    [{ email: "a@b.com", username: "ahmet", password: "sadeceharf" }, "password"],
  ])("geçersiz bilgiyi reddeder: %j", async (body, field) => {
    const r = await app.api(null, "POST", "/auth/register", body);
    expect(r.status).toBe(400);
    expect(r.data.field).toBe(field);
  });

  it("aynı kullanıcı adı veya e-posta ile ikinci hesap açılmaz", async () => {
    await app.register("tekil");
    expect((await app.api(null, "POST", "/auth/register", { email: "baska@test.com", username: "tekil", password: "sifre1234" })).status).toBe(409);
    expect((await app.api(null, "POST", "/auth/register", { email: "tekil@test.com", username: "baska", password: "sifre1234" })).status).toBe(409);
  });
});

describe("giriş / çıkış", () => {
  it("kullanıcı adı veya e-posta ile giriş yapılır", async () => {
    await app.register("veli");
    expect((await app.api(null, "POST", "/auth/login", { identifier: "veli", password: "sifre1234" })).status).toBe(200);
    expect((await app.api(null, "POST", "/auth/login", { identifier: "VELI@test.com", password: "sifre1234" })).status).toBe(200);
  });

  it("yanlış şifrede hangisinin yanlış olduğu söylenmez", async () => {
    const wrongPass = await app.api(null, "POST", "/auth/login", { identifier: "veli", password: "yanlis123" });
    const noUser = await app.api(null, "POST", "/auth/login", { identifier: "olmayan", password: "yanlis123" });
    expect(wrongPass.status).toBe(401);
    expect(wrongPass.data.error).toBe(noUser.data.error);
  });

  it("'oturumu açık tut' 30 günlük çerez verir, yoksa oturum çerezi", async () => {
    const remember = await app.api(null, "POST", "/auth/login", { identifier: "veli", password: "sifre1234", remember: true });
    const session = await app.api(null, "POST", "/auth/login", { identifier: "veli", password: "sifre1234" });
    expect(remember.setCookie).toMatch(/Max-Age=2592000/);
    expect(session.setCookie).not.toMatch(/Max-Age/);
  });

  it("/me oturumdaki kullanıcıyı döner, çıkıştan sonra 401", async () => {
    const u = await app.register("ayse");
    expect((await app.api(u.cookie, "GET", "/auth/me")).data.user.username).toBe("ayse");
    const out = await app.api(u.cookie, "POST", "/auth/logout", {});
    expect(out.setCookie).toMatch(/token=;/);
    expect((await app.api(null, "GET", "/auth/me")).status).toBe(401);
    expect((await app.api("token=sahte", "GET", "/auth/me")).status).toBe(401);
  });
});

describe("şifre sıfırlama", () => {
  it("tek kullanımlık linkle şifre değişir", async () => {
    await app.register("unutkan");
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const r = await app.api(null, "POST", "/auth/forgot-password", { email: "unutkan@test.com" });
    const token = log.mock.calls.flat().join(" ").match(/token=([a-f0-9]+)/)?.[1];
    log.mockRestore();
    expect(r.status).toBe(200);
    expect(token).toBeTruthy();

    expect((await app.api(null, "POST", "/auth/reset-password", { token, password: "yeniSifre99" })).status).toBe(200);
    expect((await app.api(null, "POST", "/auth/reset-password", { token, password: "yeniSifre99" })).status).toBe(400); // ikinci kez olmaz
    expect((await app.api(null, "POST", "/auth/login", { identifier: "unutkan", password: "sifre1234" })).status).toBe(401);
    expect((await app.api(null, "POST", "/auth/login", { identifier: "unutkan", password: "yeniSifre99" })).status).toBe(200);
  });

  it("kayıtlı olmayan e-postada da aynı cevap (hangi e-postaların kayıtlı olduğu sızmaz)", async () => {
    const a = await app.api(null, "POST", "/auth/forgot-password", { email: "kimse@test.com" });
    const b = await app.api(null, "POST", "/auth/forgot-password", { email: "unutkan@test.com" });
    expect(a.status).toBe(200);
    expect(a.data).toEqual(b.data);
  });
});
