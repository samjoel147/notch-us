/**
 * Shared plugin translation message bus.
 *
 * Kept separate from `core/i18n.ts` so `core/plugins/store.ts` and pure helpers
 * like `core/shortcuts.ts` do not pull in `.json5` / `import.meta.glob` imports
 * when loaded outside Vite (e.g., Node unit tests).
 */
let pluginMessages: Record<string, Record<string, string>> = {};
let pluginMessagesVersion = 0;
const pluginMessageListeners = new Set<() => void>();

export function subscribePluginMessages(listener: () => void) {
	pluginMessageListeners.add(listener);
	return () => void pluginMessageListeners.delete(listener);
}

export function setPluginMessages(messages: Record<string, Record<string, string>>) {
	pluginMessages = messages;
	pluginMessagesVersion++;
	for (const l of pluginMessageListeners) l();
}

export function getPluginMessages() {
	return pluginMessages;
}

export function getPluginMessagesVersion() {
	return pluginMessagesVersion;
}
