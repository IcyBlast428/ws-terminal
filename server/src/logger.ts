type Fields = Record<string, unknown>;
type Entry = Fields & { time: string; event: string; node: string };
const entries: Entry[] = [];
let nodeName = '';
export function configure(node: string) {
  nodeName = node;
}
export function log(event: string, fields: Fields = {}) {
  const entry = {
    time: new Date().toISOString(),
    event,
    node: nodeName,
    ...fields
  };
  entries.push(entry);
  if (entries.length > 200) entries.shift();
  process.stdout.write(`${JSON.stringify(entry)}\n`);
}

export function error(event: string, err: unknown, fields: Fields = {}) {
  log(event, {
    ...fields,
    error: err instanceof Error ? err.message : String(err)
  });
}

export function recent() {
  return [...entries];
}
export type Logger = { log: typeof log; error: typeof error };
