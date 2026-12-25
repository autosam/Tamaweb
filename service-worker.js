let channel = null;
try {
  if (typeof BroadcastChannel === "function") {
    channel = new BroadcastChannel("sw-messages");
  }
} catch (err) {
  console.warn("[SW] BroadcastChannel unavailable:", err);
}

let definitionsLoaded = false;
let CACHE_NAME = null;

function ensureDefinitions() {
  if (definitionsLoaded) {
    return;
  }
  self.importScripts(
    "src/Version.js",
    "resources/data/CharacterDefinitions.js",
    "resources/data/SpriteDefinitions.js",
    "resources/data/SoundDefinitions.js"
  );
  CACHE_NAME = `tamaweb-${VERSION}`;
  definitionsLoaded = true;
}

function getAssets() {
  ensureDefinitions();
  return [
    // main
    "index.html",
    "styles.css",
    "themes.css",
    // scripts
    "src/Version.js",
    "src/UiHelper.js",
    "src/Main.js",
    "src/Activities.js",
    "src/App.js",
    "src/app/scene.js",
    "src/app/handlers.js",
    "src/Drawer.js",
    "src/Object2d.js",
    "src/Pet.js",
    "src/PetDefinition.js",
    "src/Definitions.js",
    "src/Utils.js",
    "src/Missions.js",
    "src/StoryGen.js",
    "src/Plant.js",
    "src/Animal.js",
    "src/Prefab.js",
    // libs
    "src/libs/noise.js",
    "src/libs/moment.js",
    "src/libs/idb-keyval.js",
    "src/libs/profanity-cleaner-0.0.3.js",
    // font awesome
    "src/libs/font-awesome/css/fontawesome.min.css",
    "src/libs/font-awesome/css/solid.min.css",
    "src/libs/font-awesome/webfonts/fa-solid-900.woff2",
    // other
    "resources/font/PixelifySans-VariableFont_wght.ttf",
    "resources/font/PixelColeco.otf",
    // def data
    "resources/data/CharacterDefinitions.js",
    "resources/data/SpriteDefinitions.js",
    "resources/data/GrowthChart.js",
    "resources/data/SoundDefinitions.js",
    ...SPRITES,
    ...ALL_PLAYABLE_CHARACTERS,
    ...NPC_CHARACTERS,
    ...ANIMAL_CHARACTERS,
    ...SOUNDS,
  ];
}

function optOutServiceWorkerAutoPreload(installEvent) {
  try {
    if (
      typeof installEvent.addRoutes === "function" &&
      typeof URLPattern !== "undefined"
    ) {
      installEvent.addRoutes({
        condition: {
          urlPattern: new URLPattern({}),
        },
        source: "fetch-event",
      });
    }
  } catch (err) {
    console.warn("[SW] addRoutes unsupported:", err);
  }
}

self.addEventListener("install", (e) => {
  self.skipWaiting();

  channel?.postMessage({ type: "install" });
  optOutServiceWorkerAutoPreload(e);

  e.waitUntil(
    (async () => {
      try {
        const assets = getAssets();
        const cache = await caches.open(CACHE_NAME);
        await cacheInBatches(cache, assets);
      } catch (err) {
        console.error("[SW] Install FAILED, clearing corrupted cache", err);
        if (CACHE_NAME) {
          await caches.delete(CACHE_NAME);
        }
        throw err;
      }
    })()
  );
});

self.addEventListener("activate", (event) => {
  channel?.postMessage({ type: "activate" });
  event.waitUntil(
    (async () => {
      ensureDefinitions();
      const keys = await caches.keys();
      const deletePromises = keys.map(async (cache) => {
        if (cache !== CACHE_NAME) {
          console.log("[SW] Removing old cache: " + cache);
          return caches.delete(cache);
        }
      });
      await Promise.all(deletePromises);
      self.clients.claim();
    })()
  );
});

const notFoundResponse = () => new Response("", { status: 404 });

const respond = (event, promise) => {
  event.respondWith(
    Promise.resolve(promise).catch(() => notFoundResponse())
  );
};

const matchCache = (request) =>
  caches.match(request).then((cached) => cached || notFoundResponse());

self.addEventListener("fetch", (event) => {
  if (!event.request.url.startsWith(self.location.origin)) return;

  if (event.request.headers.get("range")) {
    respond(
      event,
      fetch(event.request).catch(() => matchCache(event.request))
    );
    return;
  }

  handleOfflineFirst(event);
});

const handleOfflineFirst = (event) => {
  respond(
    event,
    caches.match(event.request).then((cachedResponse) => {
      if (cachedResponse) {
        return cachedResponse;
      }

      ensureDefinitions();
      return caches.open(CACHE_NAME).then((cache) =>
        fetch(event.request).then((response) => {
          if (
            !response ||
            response.status !== 200 ||
            response.type !== "basic"
          ) {
            return response;
          }
          cache.put(event.request, response.clone());
          return response;
        })
      );
    })
  );
};

const handleOnlineFirst = (event) => {
  respond(
    event,
    fetch(event.request)
      .then((response) => {
        if (!response || response.status !== 200 || response.type !== "basic") {
          return response;
        }

        ensureDefinitions();
        return caches.open(CACHE_NAME).then((cache) => {
          cache.put(event.request, response.clone());
          return response;
        });
      })
      .catch(() => matchCache(event.request))
  );
};

async function cacheInBatches(cache, assets, batchSize = 20) {
  for (let i = 0; i < assets.length; i += batchSize) {
    const batch = assets.slice(i, i + batchSize);
    await Promise.all(
      batch.map((asset) =>
        cache.add(asset).catch((err) => {
          console.warn("[SW] Failed to cache asset:", asset, err);
        })
      )
    );
  }
}
