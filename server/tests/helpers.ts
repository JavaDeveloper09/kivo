import type { AddressInfo } from "node:net";
import { io, type Socket } from "socket.io-client";
import { createServer } from "../src/app.js";
import { getIO } from "../src/realtime.js";
import { prisma } from "../src/lib/prisma.js";

export type TestUser = { cookie: string; user: { id: string; username: string; displayName: string; email: string } };

/** Bütün tabloları boşalt (her test dosyası temiz bir veritabanıyla başlar) */
export async function resetDb() {
  await prisma.$executeRawUnsafe(
    `TRUNCATE "Attachment", "Message", "Channel", "Member", "Server", "PasswordResetToken", "Announcement", "User" CASCADE`,
  );
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Uygulamayı rastgele boş bir portta başlat; HTTP ve WebSocket yardımcılarını döner */
export async function startApp() {
  await resetDb();
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, resolve));
  const base = `http://localhost:${(server.address() as AddressInfo).port}`;
  const sockets: Socket[] = [];

  async function api<T = any>(cookie: string | null, method: string, path: string, body?: unknown) {
    const res = await fetch(base + "/api" + path, {
      method,
      headers: { "Content-Type": "application/json", ...(cookie ? { cookie } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const data = (await res.json().catch(() => ({}))) as T;
    return { status: res.status, data, setCookie: res.headers.get("set-cookie") };
  }

  async function register(username: string, extra: Record<string, unknown> = {}): Promise<TestUser> {
    const r = await api(null, "POST", "/auth/register", { email: `${username}@test.com`, username, password: "sifre1234", ...extra });
    if (r.status !== 201) throw new Error(`Kayıt başarısız: ${JSON.stringify(r.data)}`);
    return { cookie: r.setCookie!.split(";")[0], user: r.data.user };
  }

  function connect(cookie: string) {
    return new Promise<Socket>((resolve, reject) => {
      const s = io(base, { extraHeaders: { cookie }, transports: ["websocket"], reconnection: false });
      sockets.push(s);
      s.on("connect", () => resolve(s));
      s.on("connect_error", reject);
    });
  }

  /** Bir olayın gelmesini bekle (gelmezse hata) */
  function waitFor<T = any>(socket: Socket, event: string, match: (data: T) => boolean = () => true, ms = 3000) {
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`"${event}" olayı gelmedi`)), ms);
      const handler = (data: T) => {
        if (!match(data)) return;
        clearTimeout(timer);
        socket.off(event, handler);
        resolve(data);
      };
      socket.on(event, handler);
    });
  }

  /** Belirli bir sürede olayın GELMEDİĞİNİ doğrula (gizlilik testleri için) */
  async function expectNoEvent(socket: Socket, event: string, ms = 300) {
    let got = false;
    const handler = () => (got = true);
    socket.on(event, handler);
    await sleep(ms);
    socket.off(event, handler);
    return !got;
  }

  async function close() {
    sockets.forEach((s) => s.disconnect());
    getIO().close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }

  return { base, api, register, connect, waitFor, expectNoEvent, close };
}

export const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(200, 7)]);
