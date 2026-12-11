import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startApp, type TestUser } from "./helpers.js";

let app: Awaited<ReturnType<typeof startApp>>;
let ali: TestUser, ayse: TestUser, yabanci: TestUser;
let srv: any, voice1: any, voice2: any, text: any;

const jwtPayload = (t: string) => JSON.parse(Buffer.from(t.split(".")[1], "base64url").toString());

beforeAll(async () => {
  app = await startApp();
  [ali, ayse, yabanci] = await Promise.all([app.register("ali"), app.register("ayse"), app.register("yabanci")]);
  srv = (await app.api(ali.cookie, "POST", "/servers", { name: "Ses" })).data.server;
  await app.api(ayse.cookie, "POST", `/invites/${srv.inviteCode}/join`);
  voice1 = srv.channels.find((c: any) => c.type === "VOICE");
  text = srv.channels.find((c: any) => c.type === "TEXT");
  voice2 = (await app.api(ali.cookie, "POST", `/servers/${srv.id}/channels`, { name: "Oyun", type: "VOICE" })).data.channel;
});
afterAll(() => app.close());

describe("ses bileti (LiveKit token)", () => {
  it("üyeye doğru odaya, 2 saatlik bilet verilir", async () => {
    const r = await app.api(ali.cookie, "POST", `/channels/${voice1.id}/voice-token`);
    expect(r.status).toBe(200);
    expect(r.data.url).toBe("wss://test.livekit.cloud");
    const p = jwtPayload(r.data.token);
    expect(p).toMatchObject({ sub: ali.user.id, video: { room: `voice-${voice1.id}`, roomJoin: true } });
    expect(p.exp - p.nbf).toBeLessThanOrEqual(7200);
  });

  it("yazı kanalına ve üye olmayana bilet verilmez", async () => {
    expect((await app.api(ali.cookie, "POST", `/channels/${text.id}/voice-token`)).status).toBe(404);
    expect((await app.api(yabanci.cookie, "POST", `/channels/${voice1.id}/voice-token`)).status).toBe(404);
  });
});

describe("ses kanalında kim var", () => {
  it("girince, mikrofonu kapatınca ve kanal değiştirince üyelere bildirilir", async () => {
    const sAli = await app.connect(ali.cookie);
    const sAyse = await app.connect(ayse.cookie);
    const sYab = await app.connect(yabanci.cookie);
    const noLeak = app.expectNoEvent(sYab, "voice:state", 500);

    let state = app.waitFor(sAyse, "voice:state", (v: any) => v.channelId === voice1.id && v.users.length === 1);
    expect((await sAli.emitWithAck("voice:join", { channelId: voice1.id })).ok).toBe(true);
    expect((await state).users[0].userId).toBe(ali.user.id);

    state = app.waitFor(sAyse, "voice:state", (v: any) => v.users[0]?.muted === true);
    sAli.emit("voice:update", { muted: true });
    await state;

    const left = app.waitFor(sAyse, "voice:state", (v: any) => v.channelId === voice1.id && v.users.length === 0);
    const joined = app.waitFor(sAyse, "voice:state", (v: any) => v.channelId === voice2.id && v.users.length === 1);
    await sAli.emitWithAck("voice:join", { channelId: voice2.id });
    await Promise.all([left, joined]);
    expect(await noLeak).toBe(true);

    const detail = await app.api(ayse.cookie, "GET", `/servers/${srv.id}`);
    expect(detail.data.server.voice[voice2.id]).toHaveLength(1);
  });

  it("yazı kanalına ve üye olmayanın girişi reddedilir; bağlantı kopunca kanaldan düşülür", async () => {
    const sAli = await app.connect(ali.cookie);
    const sAyse = await app.connect(ayse.cookie);
    const sYab = await app.connect(yabanci.cookie);
    expect((await sAli.emitWithAck("voice:join", { channelId: text.id })).ok).toBe(false);
    expect((await sYab.emitWithAck("voice:join", { channelId: voice1.id })).ok).toBe(false);

    await sAyse.emitWithAck("voice:join", { channelId: voice1.id });
    const dropped = app.waitFor(sAli, "voice:state", (v: any) => v.channelId === voice1.id && v.users.length === 0);
    sAyse.disconnect();
    await dropped;
  });
});
