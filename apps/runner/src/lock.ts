const locks = new Map<string, Promise<void>>();

export async function withProjectLock<T>(key: string, task: () => Promise<T>): Promise<T> {
  const previous = locks.get(key);
  const previousDone = previous ? previous.catch(() => undefined) : Promise.resolve();
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const mine = previousDone.then(() => gate);
  locks.set(key, mine);

  await previousDone;
  try {
    return await task();
  } finally {
    release();
    if (locks.get(key) === mine) locks.delete(key);
  }
}
