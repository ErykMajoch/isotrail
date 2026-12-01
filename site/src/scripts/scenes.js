// The scene worker, started by the first call that needs it. The worker's
// code and its time zones are large, so a page that has shown no hike has
// fetched neither. The cache of what the data services answered is read
// here, as that needs no worker
//
//   const scenes = new Scenes(runtime);
//   scenes.start();                      begins the downloads, for a head start
//   await scenes.check('options', {…});  starts the worker if it must

// The worker keeps its downloads in this cache, each with its size in a header
const CACHE = 'isotrail-data';
const BYTES = 'x-isotrail-bytes';

export class Scenes {
  #runtime;
  #worker;

  constructor(runtime) {
    this.#runtime = runtime;
  }

  get started() {
    return this.#worker !== undefined;
  }

  // Resolves to the worker, which loads its code as it starts
  start() {
    this.#worker ??= import(/* @vite-ignore */ `${this.#runtime}scene/scene.js`).then(({ SceneWorker }) => new SceneWorker());
    // A failed start is told by the call that needed the worker
    this.#worker.catch(() => {});
    return this.#worker;
  }

  async build(gpx, settings) {
    return (await this.start()).build(gpx, settings);
  }

  async check(what, text, name) {
    return (await this.start()).check(what, text, name);
  }

  async checkServers(gpx, settings) {
    return (await this.start()).checkServers(gpx, settings);
  }

  async adjust(scene, options) {
    return (await this.start()).adjust(scene, options);
  }

  async command(options, input, output) {
    return (await this.start()).command(options, input, output);
  }

  // What the cache holds: `{ bytes, entries }`. Outside a secure context
  // there is no cache, and it holds nothing
  async cacheSize() {
    let bytes = 0;
    let entries = 0;
    try {
      const cache = await caches.open(CACHE);
      for (const request of await cache.keys()) {
        const stored = await cache.match(request);
        bytes += Number(stored?.headers.get(BYTES) ?? 0);
        entries++;
      }
    } catch {
      // Counted as far as it could be read
    }
    return { bytes, entries };
  }

  async clearCache() {
    try {
      await caches.delete(CACHE);
    } catch {
      // No cache to clear
    }
    return { bytes: 0, entries: 0 };
  }

  terminate() {
    this.#worker?.then((worker) => worker.terminate(), () => {});
  }
}
