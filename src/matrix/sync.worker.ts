import {IndexedDBStoreWorker} from 'matrix-js-sdk/lib/indexeddb-worker'

const worker = new IndexedDBStoreWorker(self.postMessage.bind(self) as ConstructorParameters<typeof IndexedDBStoreWorker>[0])
self.onmessage = worker.onMessage
