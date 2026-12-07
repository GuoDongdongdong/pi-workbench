// Coalesce session changes so a fast model cannot flood browsers with wakeups.
export function createUpdates() {
	const listeners = new Set<() => void>();
	let pending: ReturnType<typeof setTimeout> | undefined;
	return {
		subscribe(listener: () => void) {
			listeners.add(listener);
			return () => { listeners.delete(listener); };
		},
		notify() {
			if (!listeners.size || pending) return;
			pending = setTimeout(() => {
				pending = undefined;
				for (const listener of listeners) listener();
			}, 80);
		},
	};
}
