// `expo-sqlite/kv-store` for tests: the native one does not load in Node, and several modules
// read it as soon as they are imported.
const values = new Map<string, string>();

export default {
  getItemSync: (key: string) => values.get(key) ?? null,
  setItemSync: (key: string, value: string) => void values.set(key, value),
  removeItemSync: (key: string) => void values.delete(key),
  getItem: async (key: string) => values.get(key) ?? null,
  setItem: async (key: string, value: string) => void values.set(key, value),
  removeItem: async (key: string) => void values.delete(key),
};
