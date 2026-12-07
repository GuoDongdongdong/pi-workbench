export function createLiveUpdates(headers, onUpdate) {
  let current;
  return (session) => {
    if (current?.session === session) return;
    current?.controller.abort();
    if (!session) {
      current = undefined;
      return;
    }
    const connection = { session, controller: new AbortController() };
    current = connection;
    void listen(connection);
  };

  async function listen(connection) {
    try {
      const response = await fetch(`/events?${new URLSearchParams({ session: connection.session })}`, {
        headers, signal: connection.controller.signal,
      });
      if (!response.ok) return;
      // This feed carries only wakeups, so a partial frame is enough to fetch the latest snapshot.
      for await (const chunk of response.body) {
        if (current !== connection) break;
        if (chunk.length) onUpdate();
      }
    } catch {
      // Periodic snapshots also recover from dropped update streams.
    } finally {
      if (current === connection) current = undefined;
    }
  }
}
