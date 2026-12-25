import { afterEach, expect, test } from "bun:test";
import { parseThirdPartyProviderConfig, sendThirdPartyPush, serverChanExample, wecomRobotExample, wxPusherExample } from "@/server/push/third-party-provider";

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

test("wecom robot and wxpusher examples parse as valid third-party configs", () => {
  for (const example of [serverChanExample, wecomRobotExample, wxPusherExample]) {
    const config = parseThirdPartyProviderConfig(example);
    expect(config.method).toBe("POST");
    expect(config.endpoint.startsWith("https://")).toBe(true);
  }
  expect(parseThirdPartyProviderConfig(wecomRobotExample).success).toEqual({ field: "errcode", value: 0 });
  expect(parseThirdPartyProviderConfig(wxPusherExample).success).toEqual({ field: "code", value: 1000 });
});

test("wecom robot push renders title/content and checks errcode", async () => {
  let sentBody = "";
  globalThis.fetch = (async (_url: string, init: RequestInit) => {
    sentBody = String(init.body);
    return Response.json({ errcode: 0, errmsg: "ok" });
  }) as typeof fetch;
  await sendThirdPartyPush(parseThirdPartyProviderConfig(wecomRobotExample), { title: "买家已付款", content: "订单码 A1B2C3" });
  const body = JSON.parse(sentBody);
  expect(body.msgtype).toBe("text");
  expect(body.text.content).toContain("买家已付款");
  expect(body.text.content).toContain("A1B2C3");
});

test("wxpusher push renders spt payload and checks code 1000", async () => {
  let sentBody = "";
  globalThis.fetch = (async (_url: string, init: RequestInit) => {
    sentBody = String(init.body);
    return Response.json({ code: 1000, data: [{ code: 1000 }] });
  }) as typeof fetch;
  await sendThirdPartyPush(parseThirdPartyProviderConfig(wxPusherExample), { title: "买家已付款", content: "订单码 A1B2C3" });
  const body = JSON.parse(sentBody);
  expect(body.content).toContain("A1B2C3");
  expect(body.summary).toBe("买家已付款");
  expect(body.contentType).toBe(1);
});

test("wxpusher non-1000 code is a send failure", async () => {
  globalThis.fetch = (async () => Response.json({ code: 1001 })) as typeof fetch;
  await expect(sendThirdPartyPush(parseThirdPartyProviderConfig(wxPusherExample), { title: "t", content: "c" })).rejects.toThrow("THIRD_PARTY_SEND_FAILED");
});
