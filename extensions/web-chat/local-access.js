// Get a bearer token from the local workbench without a browser pairing step.
export async function readLocalAccessToken() {
  try {
    const response = await fetch("/local-access", {
      method: "POST",
      headers: { "X-Pi-Web-Chat": "bootstrap" },
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) return undefined;
    const { token } = await response.json();
    return typeof token === "string" && /^[a-f0-9]{64}$/.test(token) ? token : undefined;
  } catch {
    return undefined;
  }
}
