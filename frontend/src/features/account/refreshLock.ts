const lockName = 'partysync-refresh'

export function withRefreshLock<T>(run: () => Promise<T>): Promise<T> {
  if (navigator.locks) return navigator.locks.request(lockName, run)
  if (typeof indexedDB === 'undefined') return run()

  return new Promise<T>((resolve, reject) => {
    let opening: IDBOpenDBRequest
    try { opening = indexedDB.open(lockName, 1) }
    catch { void run().then(resolve, reject); return }
    opening.onupgradeneeded = () => { opening.result.createObjectStore('refresh') }
    opening.onerror = () => { void run().then(resolve, reject) }
    opening.onsuccess = () => {
      const db = opening.result
      let transaction: IDBTransaction
      try { transaction = db.transaction('refresh', 'readwrite') }
      catch { db.close(); void run().then(resolve, reject); return }

      const store = transaction.objectStore('refresh')
      let started = false
      let finished = false
      transaction.oncomplete = () => db.close()
      transaction.onabort = () => {
        db.close()
        if (!started) void run().then(resolve, reject)
      }
      // An overlapping readwrite transaction in another tab waits for this one.
      // Keep a read queued until fetch has processed the rotated cookie.
      const keepAlive = () => {
        store.get(lockName).onsuccess = () => {
          if (finished) return
          keepAlive()
          if (started) return
          started = true
          void run().then(resolve, reject).finally(() => { finished = true })
        }
      }
      keepAlive()
    }
  })
}
