// A storage stand-in records every write, including the legacy migration. Browser-engine key cloning is covered by CI's phone spec.
export function recordingIndexedDb() {
  const kept = new Map<IDBValidKey, unknown>();
  const writes: { key: IDBValidKey; value: unknown }[] = [];
  const factory = { open: () => {
    const open = {} as IDBOpenDBRequest;
    const db = { objectStoreNames: { contains: () => true }, close: () => {}, transaction: () => {
      let pending = 0, ended = false;
      const tx = {} as IDBTransaction;
      const request = <T>(work: () => T): IDBRequest<T> => {
        pending += 1;
        const req = {} as IDBRequest<T>;
        queueMicrotask(() => {
          Object.assign(req, { result: work() });
          req.onsuccess?.({} as Event);
          pending -= 1;
          setTimeout(() => { if (!pending && !ended) { ended = true; tx.oncomplete?.({} as Event); } }, 0);
        });
        return req;
      };
      const store = { get: (key: IDBValidKey) => request(() => kept.get(key)),
        getAllKeys: () => request(() => [...kept.keys()]),
        put: (value: unknown, key: IDBValidKey) => request(() => { writes.push({ key, value }); kept.set(key, value); return key; }),
        delete: (key: IDBValidKey) => request(() => { kept.delete(key); return undefined; }) };
      Object.assign(tx, { objectStore: () => store });
      return tx;
    } };
    queueMicrotask(() => { Object.assign(open, { result: db }); open.onsuccess?.({} as Event); });
    return open;
  } } as unknown as IDBFactory;
  return { factory, kept, writes };
}
