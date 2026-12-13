// Restoration has its own small budget. Interactive opens and writes bypass this queue.
export class RestoreQueue {
  private readonly pending = new Map<string, () => Promise<void>>();

  constructor(private readonly concurrency: number) {
    if (!Number.isInteger(concurrency) || concurrency < 1) throw new RangeError('Invalid restore limit');
  }

  add(id: string, read: () => Promise<void>) {
    this.pending.set(id, read);
  }

  prioritize(id: string) {
    const selected = this.pending.get(id);
    if (!selected) return;
    const others = [...this.pending];
    this.pending.clear();
    this.pending.set(id, selected);
    for (const [key, job] of others) this.pending.set(key, job);
  }

  cancel(id: string) {
    this.pending.delete(id);
  }

  // Reads report their own error on the corresponding tab. A failed read must release its slot.
  async run(onError: (error: unknown) => void) {
    const next = async () => {
      while (this.pending.size) {
        const entry = this.pending.entries().next().value;
        if (!entry) return;
        const [id, read] = entry;
        this.pending.delete(id);
        try {
          await read();
        } catch (error) {
          onError(error);
        }
      }
    };
    await Promise.all(Array.from({ length: this.concurrency }, next));
  }
}
