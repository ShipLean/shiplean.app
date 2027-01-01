// Passes POST /v1/findings on to the collector, with the sender's Origin, so a
// browser never sees a redirect and the apps only know this address.
const collector = "https://prod.shiplean.app/v1/findings";

// Nothing else goes on: no cookie and nothing a sender could pose as ours.
const forwarded = ["Content-Type", "Origin", "User-Agent", "Accept-Language"];

const anyOrigin = { "Access-Control-Allow-Origin": "*" };

export async function onRequest({ request, env }) {
  if (request.method !== "POST") {
    return new Response(null, { status: 405, headers: { ...anyOrigin, Allow: "POST" } });
  }

  const headers = new Headers();
  for (const name of forwarded) {
    const value = request.headers.get(name);
    if (value !== null) headers.set(name, value);
  }
  const body = await request.arrayBuffer();

  let answer;
  try {
    // FINDINGS_UPSTREAM is for tests and local runs; the live site never sets it.
    answer = await fetch(env.FINDINGS_UPSTREAM ?? collector, {
      method: "POST",
      headers,
      body,
      redirect: "manual",
    });
  } catch {
    return badGateway();
  }

  // A redirect would hide the app's domain from the next request.
  if (answer.status >= 300 && answer.status < 400) return badGateway();

  const allowOrigin = answer.headers.get("Access-Control-Allow-Origin");
  return new Response(answer.body, {
    status: answer.status,
    headers: allowOrigin === null ? {} : { "Access-Control-Allow-Origin": allowOrigin },
  });
}

function badGateway() {
  return new Response(null, { status: 502, headers: anyOrigin });
}
