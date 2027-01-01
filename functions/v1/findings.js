// Passes POST /v1/findings on to the collector, with the sender's Origin, so a
// browser never sees a redirect and the apps only know this address.
const collector = "https://prod.shiplean.app/v1/findings";

// Nothing else goes on: no cookie and nothing a sender could pose as ours.
const forwarded = ["Content-Type", "Origin", "User-Agent", "Accept-Language"];

// The collector's own limit. Most of what is over it can be refused unread.
const maxBytes = 65_536;

// The libraries give up after this long.
const timeLimit = 10_000;

// On every answer, whoever made it: an error page from a proxy has no CORS header.
const anyOrigin = { "Access-Control-Allow-Origin": "*" };

export async function onRequest({ request, env }) {
  if (request.method !== "POST") {
    return empty(405, { Allow: "POST" });
  }
  if (Number(request.headers.get("Content-Length")) > maxBytes) return empty(413);

  const headers = new Headers();
  for (const name of forwarded) {
    const value = request.headers.get(name);
    if (value !== null) headers.set(name, value);
  }

  let answer;
  try {
    const body = await request.arrayBuffer();
    // FINDINGS_UPSTREAM is for tests and local runs; the live site never sets it.
    answer = await fetch(env.FINDINGS_UPSTREAM ?? collector, {
      method: "POST",
      headers,
      body,
      redirect: "manual",
      signal: AbortSignal.timeout(timeLimit),
    });
  } catch (error) {
    return empty(error.name === "TimeoutError" ? 504 : 502);
  }

  // A redirect would hide the app's domain from the next request.
  if (answer.status >= 300 && answer.status < 400) return empty(502);

  return new Response(answer.body, { status: answer.status, headers: anyOrigin });
}

function empty(status, headers = {}) {
  return new Response(null, { status, headers: { ...anyOrigin, ...headers } });
}
