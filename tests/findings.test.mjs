import assert from "node:assert/strict";
import { createServer } from "node:http";
import { after, afterEach, before, beforeEach, test } from "node:test";

import { onRequest } from "../functions/v1/findings.js";

const realFetch = globalThis.fetch;
const batch = JSON.stringify({ app: "ExampleApp", library: "js/0.1.0", sent: 1, events: [{ name: "a", at: 1 }] });

let server;
let upstream;
let received;
let reply;
let fetched;

before(async () => {
  server = createServer((request, response) => {
    const chunks = [];
    request.on("data", (chunk) => chunks.push(chunk));
    request.on("end", () => {
      received.push({
        method: request.method,
        url: request.url,
        headers: request.headers,
        body: Buffer.concat(chunks).toString(),
      });
      if (reply.never) return;
      response.writeHead(reply.status, reply.headers);
      response.end(reply.body);
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  upstream = `http://127.0.0.1:${server.address().port}/v1/findings`;
});

after(() => {
  server.closeAllConnections();
  server.close();
});

beforeEach(() => {
  received = [];
  fetched = [];
  reply = { status: 204, headers: { "Access-Control-Allow-Origin": "*" } };
  // No test may reach a real host, whatever the function asks for.
  globalThis.fetch = (url, options) => {
    fetched.push(String(url));
    assert.equal(new URL(url).hostname, "127.0.0.1");
    return realFetch(url, options);
  };
});

afterEach(() => {
  globalThis.fetch = realFetch;
});

function send({ method = "POST", headers = {}, body = batch, env = { FINDINGS_UPSTREAM: upstream } } = {}) {
  const request = new Request("https://site.test/v1/findings", {
    method,
    headers,
    body: method === "POST" ? body : undefined,
  });
  return onRequest({ request, env });
}

const sentHeaders = {
  "Content-Type": "text/plain",
  Origin: "https://app.example.com",
  "User-Agent": "ExampleBrowser/1.0",
  "Accept-Language": "en-AU",
};

test("forwards the body and the four headers, and no cookie", async () => {
  const answer = await send({
    headers: { ...sentHeaders, Cookie: "session=secret", Authorization: "Bearer secret" },
  });

  assert.equal(answer.status, 204);
  assert.equal(received.length, 1);
  assert.equal(received[0].method, "POST");
  assert.equal(received[0].url, "/v1/findings");
  assert.equal(received[0].body, batch);
  for (const [name, value] of Object.entries(sentHeaders)) {
    assert.equal(received[0].headers[name.toLowerCase()], value, name);
  }
  assert.equal(received[0].headers.cookie, undefined);
  assert.equal(received[0].headers.authorization, undefined);
});

test("drops the address and key headers that a sender made up", async () => {
  await send({
    headers: {
      ...sentHeaders,
      "X-Findings-Client-IP": "203.0.113.9",
      "X-Findings-Key": "guess",
      "CF-Connecting-IP": "203.0.113.10",
    },
  });

  assert.equal(received[0].headers.origin, sentHeaders.Origin);
  assert.deepEqual(
    Object.keys(received[0].headers).filter((name) => name.startsWith("x-findings") || name.startsWith("cf-")),
    [],
  );
});

test("passes a 429 back with its CORS header", async () => {
  reply = { status: 429, headers: { "Access-Control-Allow-Origin": "*" }, body: "slow down" };

  const answer = await send({ headers: sentHeaders });

  assert.equal(answer.status, 429);
  assert.equal(answer.headers.get("Access-Control-Allow-Origin"), "*");
  assert.equal(await answer.text(), "slow down");
});

test("adds the CORS header to an error that came without one", async () => {
  reply = { status: 503, headers: {}, body: "unavailable" };

  const answer = await send({ headers: sentHeaders });

  assert.equal(answer.status, 503);
  assert.equal(answer.headers.get("Access-Control-Allow-Origin"), "*");
  assert.equal(await answer.text(), "unavailable");
});

test("forwards a body of 65,536 bytes", async () => {
  const body = "x".repeat(65_536);

  const answer = await send({ headers: { ...sentHeaders, "Content-Length": "65536" }, body });

  assert.equal(answer.status, 204);
  assert.equal(received[0].body.length, 65_536);
});

test("answers 413 to a body of 65,537 bytes and sends nothing on", async () => {
  const body = "x".repeat(65_537);

  const answer = await send({ headers: { ...sentHeaders, "Content-Length": "65537" }, body });

  assert.equal(answer.status, 413);
  assert.equal(answer.headers.get("Access-Control-Allow-Origin"), "*");
  assert.deepEqual(fetched, []);
});

test("leaves a long body of unstated length to the collector", async () => {
  reply = { status: 413, headers: {} };

  const answer = await send({ headers: sentHeaders, body: "x".repeat(65_537) });

  assert.equal(answer.status, 413);
  assert.equal(received[0].body.length, 65_537);
});

test("answers 502 when the sender's body cannot be read", async () => {
  const request = {
    method: "POST",
    headers: new Headers(sentHeaders),
    arrayBuffer: () => Promise.reject(new TypeError("connection lost")),
  };

  const answer = await onRequest({ request, env: { FINDINGS_UPSTREAM: upstream } });

  assert.equal(answer.status, 502);
  assert.equal(answer.headers.get("Access-Control-Allow-Origin"), "*");
  assert.deepEqual(fetched, []);
});

test("answers 504 when production takes more than 10 seconds", { timeout: 2000 }, async (t) => {
  const realTimeout = AbortSignal.timeout.bind(AbortSignal);
  const limit = t.mock.method(AbortSignal, "timeout", () => realTimeout(100));
  reply = { never: true };

  const answer = await send({ headers: sentHeaders });

  assert.deepEqual(limit.mock.calls.map((call) => call.arguments), [[10_000]]);
  assert.equal(received.length, 1);
  assert.equal(answer.status, 504);
  assert.equal(answer.headers.get("Access-Control-Allow-Origin"), "*");
});

test("answers 502 with the CORS header when production is down", async () => {
  const closed = createServer();
  await new Promise((resolve) => closed.listen(0, "127.0.0.1", resolve));
  const down = `http://127.0.0.1:${closed.address().port}/v1/findings`;
  await new Promise((resolve) => closed.close(resolve));

  const answer = await send({ headers: sentHeaders, env: { FINDINGS_UPSTREAM: down } });

  assert.deepEqual(fetched, [down]);
  assert.equal(answer.status, 502);
  assert.equal(answer.headers.get("Access-Control-Allow-Origin"), "*");
});

test("answers 502 to a redirect and does not follow it", async () => {
  reply = { status: 307, headers: { Location: "/elsewhere" } };

  const answer = await send({ headers: sentHeaders });

  assert.equal(answer.status, 502);
  assert.equal(answer.headers.get("Location"), null);
  assert.equal(answer.headers.get("Access-Control-Allow-Origin"), "*");
  assert.deepEqual(received.map((request) => request.url), ["/v1/findings"]);
});

for (const method of ["GET", "OPTIONS", "PUT", "DELETE"]) {
  test(`answers 405 to ${method} and sends nothing on`, async () => {
    const answer = await send({ method });

    assert.equal(answer.status, 405);
    assert.equal(answer.headers.get("Allow"), "POST");
    assert.equal(answer.headers.get("Access-Control-Allow-Origin"), "*");
    assert.deepEqual(fetched, []);
  });
}

test("posts to production when no other collector is set", async () => {
  globalThis.fetch = async (url) => {
    fetched.push(url);
    return new Response(null, { status: 204 });
  };

  await send({ headers: sentHeaders, env: {} });

  assert.deepEqual(fetched, ["https://prod.shiplean.app/v1/findings"]);
});
