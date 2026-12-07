// A browser session reference carries its directory so async actions never depend on current selection.
/** @param {string} cwd @param {string} id */
export const sessionRef = (cwd, id) => `@${JSON.stringify([cwd, id])}`;

/** @param {string | null | undefined} value @returns {{cwd: string, id: string} | undefined} */
export function parseSessionRef(value) {
  if (!value?.startsWith("@")) return;
  try {
    const pair = JSON.parse(value.slice(1));
    if (!Array.isArray(pair) || pair.length !== 2) return;
    const [cwd, id] = pair;
    if (typeof cwd === "string" && cwd && typeof id === "string" && id) return { cwd, id };
  } catch { /* Malformed reference. */ }
}
