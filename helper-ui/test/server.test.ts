import { describe, expect, test } from "bun:test";

import { createHandler, type ServerDeps } from "../src/engine/server.ts";
import { mkRequest as req } from "./helpers.ts";

function handler(overrides: Partial<ServerDeps> = {}): (req: Request) => Promise<Response> {
  return createHandler({ version: "v1.2.3-test", ...overrides });
}

describe("GET /ping", () => {
  test("returnerar version i text", async () => {
    const res = await handler()(req("/ping"));
    expect(res.status).toBe(200);
    expect(await res.text()).toContain("ava-helper v1.2.3-test");
  });
});

describe("GET /version", () => {
  test("returnerar current i JSON", async () => {
    const res = await handler()(req("/version"));
    const body = (await res.json()) as { current: string; updateAvailable: boolean };
    expect(body.current).toBe("v1.2.3-test");
    expect(body.updateAvailable).toBe(false);
  });

  test("updateAvailable speglar getter (ADR 0030 notis)", async () => {
    const res = await handler({ updateAvailable: () => true })(req("/version"));
    const body = (await res.json()) as { updateAvailable: boolean };
    expect(body.updateAvailable).toBe(true);
  });
});

describe("CORS", () => {
  function corsFor(origin: string): Promise<Response> {
    return handler()(req("/ping", { method: "OPTIONS", headers: { Origin: origin } }));
  }

  test("tillåter localhost", async () => {
    const res = await corsFor("http://localhost:3000");
    expect(res.status).toBe(204);
    expect(res.headers.get("Access-Control-Allow-Origin")).toBe("http://localhost:3000");
  });

  test("tillåter demons origin", async () => {
    const res = await corsFor("https://ulrik-s.github.io");
    expect(res.headers.get("Access-Control-Allow-Origin")).toBe("https://ulrik-s.github.io");
  });

  test("blockerar okänd origin", async () => {
    const res = await corsFor("https://evil.example.com");
    expect(res.headers.get("Access-Control-Allow-Origin")).toBeNull();
  });

  test("godkänd origin (trust-on-first-use) släpps in och läses per request", async () => {
    const approved: string[] = [];
    const h = handler({ approvedOrigins: () => approved });
    const opts = { method: "OPTIONS", headers: { Origin: "https://ava-crm.io" } };
    expect((await h(req("/ping", opts))).headers.get("Access-Control-Allow-Origin")).toBeNull();
    approved.push("https://ava-crm.io");
    expect((await h(req("/ping", opts))).headers.get("Access-Control-Allow-Origin")).toBe("https://ava-crm.io");
  });

  test("okänd origin rapporteras (skalet kan fråga), godkänd/utan origin gör det inte", async () => {
    const unknown: string[] = [];
    const h = handler({ extraOrigins: ["https://ok.example"], onUnknownOrigin: (o) => unknown.push(o) });
    await h(req("/ping", { headers: { Origin: "https://ava-crm.io" } }));
    await h(req("/ping", { headers: { Origin: "https://ok.example" } }));
    await h(req("/ping"));
    expect(unknown).toEqual(["https://ava-crm.io"]);
  });

  test("anrop från en godkänd origin rapporteras (felloggens buffert, #2343)", async () => {
    const calls: string[] = [];
    const h = handler({ extraOrigins: ["https://ok.example"], onApprovedCall: (o) => calls.push(o) });
    await h(req("/ping", { headers: { Origin: "https://ok.example" } }));
    await h(req("/ping", { headers: { Origin: "https://evil.example" } }));
    expect(calls).toEqual(["https://ok.example"]);
  });

  test("custom origin via extraOrigins", async () => {
    const h = handler({ extraOrigins: ["https://firma.ava.se"] });
    const res = await h(req("/ping", { method: "OPTIONS", headers: { Origin: "https://firma.ava.se" } }));
    expect(res.headers.get("Access-Control-Allow-Origin")).toBe("https://firma.ava.se");
  });
});

describe("/open routing", () => {
  test("kräver POST", async () => {
    const res = await handler()(req("/open"));
    expect(res.status).toBe(405);
  });

  test("avvisar ogiltig body", async () => {
    const res = await handler()(req("/open", { method: "POST", body: "not-json" }));
    expect(res.status).toBe(400);
  });

  test("avvisar path-traversal-filnamn", async () => {
    const res = await handler()(
      req("/open", {
        method: "POST",
        body: JSON.stringify({ downloadUrl: "http://x/f", fileName: "../etc/passwd" }),
      }),
    );
    expect(res.status).toBe(400);
  });
});

describe("/check-update", () => {
  test("500 när ej konfigurerad", async () => {
    const res = await handler()(req("/check-update", { method: "POST" }));
    expect(res.status).toBe(500);
  });

  test("202 + triggar callback", async () => {
    let called = false;
    const h = handler({ onCheckUpdate: () => { called = true; } });
    const res = await h(req("/check-update", { method: "POST" }));
    expect(res.status).toBe(202);
    expect(called).toBe(true);
  });
});

describe("GET /status", () => {
  test("tom kö när onStatus ej konfigurerad", async () => {
    const res = await handler()(req("/status"));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ pending: 0, conflict: 0, total: 0, entries: [] });
  });

  test("returnerar kö-ögonblicksbilden från onStatus", async () => {
    const snapshot = {
      pending: 1,
      conflict: 1,
      total: 2,
      entries: [
        { id: "a", uploadUrl: "http://s/1", fileName: "x.docx", enqueuedAt: 1, attempts: 0, nextAttemptAt: 1, status: "pending" as const },
        { id: "b", uploadUrl: "http://s/2", fileName: "y.docx", enqueuedAt: 2, attempts: 3, nextAttemptAt: 9, status: "conflict" as const, lastError: "HTTP 409" },
      ],
    };
    const h = handler({ onStatus: () => snapshot });
    const res = await h(req("/status"));
    expect(await res.json()).toEqual(snapshot);
  });
});

describe("POST /content", () => {
  test("503 när onContent ej konfigurerad", async () => {
    const res = await handler()(req("/content", { method: "POST" }));
    expect(res.status).toBe(503);
  });

  test("delegerar till onContent när konfigurerad", async () => {
    const h = handler({ onContent: async () => new Response("bytes", { status: 200 }) });
    const res = await h(req("/content", { method: "POST" }));
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("bytes");
  });
});

describe("POST /config", () => {
  test("503 när onConfig ej konfigurerad", async () => {
    const res = await handler()(req("/config", { method: "POST" }));
    expect(res.status).toBe(503);
  });

  test("delegerar till onConfig", async () => {
    const h = handler({ onConfig: async () => new Response("ok", { status: 200 }) });
    const res = await h(req("/config", { method: "POST" }));
    expect(res.status).toBe(200);
  });
});

describe("okänd route", () => {
  test("404", async () => {
    const res = await handler()(req("/nope"));
    expect(res.status).toBe(404);
  });
});

describe("origin-spärr före routning (#1448)", () => {
  /** Ett anrop helt utan Origin — inte en webbläsare (t.ex. skalets egen pollning). */
  function bare(path: string, init: RequestInit = {}): Request {
    return new Request(`http://127.0.0.1:48761${path}`, init);
  }

  test("okänd origin når inte /open — 403 och hanteraren körs aldrig", async () => {
    let opened = false;
    const h = handler({ onOpen: async () => { opened = true; return new Response("ok"); } });
    const res = await h(req("/open", { method: "POST", headers: { Origin: "https://evil.github.io" }, body: "{}" }));
    expect(res.status).toBe(403);
    expect(res.headers.get("Access-Control-Allow-Origin")).toBeNull();
    expect(opened).toBe(false);
  });

  test("okänd origin når inte /config, /content, /compose-mail eller /check-update", async () => {
    let called = 0;
    const touch = async (): Promise<Response> => { called++; return new Response("ok"); };
    const h = handler({ onConfig: touch, onContent: touch, onComposeMail: touch, onCheckUpdate: () => { called++; } });
    for (const path of ["/config", "/content", "/compose-mail", "/check-update"]) {
      const res = await h(req(path, { method: "POST", headers: { Origin: "https://evil.example" }, body: "{}" }));
      expect(res.status).toBe(403);
    }
    expect(called).toBe(0);
  });

  test("okänd origin får /ping (upptäckt) och rapporteras så skalet kan fråga", async () => {
    const unknown: string[] = [];
    const res = await handler({ onUnknownOrigin: (o) => unknown.push(o) })(req("/ping", { headers: { Origin: "https://ava-crm.io" } }));
    expect(res.status).toBe(200);
    expect(unknown).toEqual(["https://ava-crm.io"]);
  });

  test("okänd origin får inte läsa /status eller /version", async () => {
    const h = handler();
    expect((await h(req("/status", { headers: { Origin: "https://evil.example" } }))).status).toBe(403);
    expect((await h(req("/version", { headers: { Origin: "https://evil.example" } }))).status).toBe(403);
  });

  test("utan Origin: läsningarna går, sidoeffekterna nekas", async () => {
    let opened = false;
    const h = handler({ onOpen: async () => { opened = true; return new Response("ok"); } });
    expect((await h(bare("/ping"))).status).toBe(200);
    expect((await h(bare("/version"))).status).toBe(200);
    expect((await h(bare("/status"))).status).toBe(200);
    expect((await h(bare("/open", { method: "POST", body: "{}" }))).status).toBe(403);
    expect(opened).toBe(false);
  });

  test("godkänd origin (trust-on-first-use) når /open", async () => {
    let opened = false;
    const h = handler({
      approvedOrigins: () => ["https://ava-crm.io"],
      onOpen: async () => { opened = true; return new Response("ok"); },
    });
    const res = await h(req("/open", { method: "POST", headers: { Origin: "https://ava-crm.io" }, body: "{}" }));
    expect(res.status).toBe(200);
    expect(res.headers.get("Access-Control-Allow-Origin")).toBe("https://ava-crm.io");
    expect(opened).toBe(true);
  });
});
