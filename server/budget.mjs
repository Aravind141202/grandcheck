// A hard spending cap for the AI listener, kept by the app because the AI service may not offer one.
// Money is set aside before each call, at the most it could cost, and corrected afterwards. When the
// cap would be passed, or the running total cannot be read, no call is made and the rules carry on.
export const CAP_USD = 1;

// The highest listed price for each service, in dollars per million tokens (so tokens x price is
// millionths of a dollar). Counting at the highest price means the real bill is the same or lower.
const PRICE = { deepseek: { input: 0.30, output: 1.20 }, anthropic: { input: 0.10, output: 0.50 } };
const MOST_INPUT = 6000; // far above any request this app can send
export const MOST_OUTPUT = { deepseek: 300, anthropic: 1024 };

const price = (service, input, output) => Math.ceil(input * PRICE[service].input + output * PRICE[service].output);
export const worstCost = service => price(service, MOST_INPUT, MOST_OUTPUT[service]);

// What a finished call really used, or null if the service did not say.
export function usedCost(service, usage) {
  const input = ['input_tokens', 'cache_creation_input_tokens', 'cache_read_input_tokens'].reduce((n, k) => n + (usage?.[k] || 0), 0);
  const output = usage?.output_tokens || 0;
  return input > 0 ? price(service, input, output) : null;
}

// `store` holds one number: read() gives { value, version }, write(value, version) says whether it
// was saved. A write fails when someone else saved first, so two calls cannot use the same room.
export function createBudget(store, capUsd = CAP_USD) {
  const cap = Math.round(capUsd * 1e6);
  async function change(next) {
    for (let attempt = 0; attempt < 6; attempt++) {
      const { value, version } = await store.read();
      const to = next(value);
      if (to === null) return false;
      if (await store.write(to, version)) return true;
    }
    return false;
  }
  return {
    cap,
    spent: async () => (await store.read()).value,
    reserve: amount => change(value => (value + amount > cap ? null : value + amount)),
    settle: difference => change(value => Math.max(0, value + difference)),
  };
}

// For Docker and tests: the total lasts as long as the server runs.
export function memoryStore(start = 0) {
  let value = start, version = 0;
  return {
    read: async () => ({ value, version }),
    write: async (to, seen) => { if (seen !== version) return false; value = to; version += 1; return true; },
  };
}

// For Netlify: the total is kept in Netlify Blobs, across every function instance and deploy.
export function blobStore(open, key = 'spent') {
  return {
    async read() {
      const found = await open().getWithMetadata(key, { type: 'json' });
      if (!found) return { value: 0, version: null };
      if (!Number.isFinite(found.data?.micro)) throw new Error('unreadable total');
      return { value: found.data.micro, version: found.etag };
    },
    async write(micro, version) {
      const saved = await open().setJSON(key, { micro }, version === null ? { onlyIfNew: true } : { onlyIfMatch: version });
      return saved?.modified === true;
    },
  };
}
