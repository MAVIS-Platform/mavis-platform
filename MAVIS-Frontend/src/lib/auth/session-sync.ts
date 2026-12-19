import type { AppRole } from "@/types/domain";

export type AuthSyncEvent = {
  type: "LOGIN" | "LOGOUT" | "USER_SWITCH";
  userId: string | null;
  role: AppRole | null;
  tabId: string;
  ts: number;
};

const CHANNEL_NAME = "mavis:auth-sync";
const STORAGE_KEY = "mavis:auth-sync-event";

const TAB_ID =
  typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
    ? crypto.randomUUID()
    : `tab-${Math.random().toString(36).slice(2)}-${Date.now()}`;

let sharedChannel: BroadcastChannel | null = null;
const seenEvents = new Set<string>();

function getChannel(): BroadcastChannel | null {
  if (typeof BroadcastChannel === "undefined") return null;
  if (!sharedChannel) {
    try {
      sharedChannel = new BroadcastChannel(CHANNEL_NAME);
    } catch {
      return null;
    }
  }
  return sharedChannel;
}

function isValidEvent(raw: unknown): raw is AuthSyncEvent {
  if (!raw || typeof raw !== "object") return false;
  const candidate = raw as Record<string, unknown>;
  return (
    (candidate["type"] === "LOGIN" ||
      candidate["type"] === "LOGOUT" ||
      candidate["type"] === "USER_SWITCH") &&
    typeof candidate["tabId"] === "string" &&
    typeof candidate["ts"] === "number"
  );
}

export function clearUnscopedAuthStorage(): void {
  if (typeof window === "undefined") return;
  try {
    const storage = window.sessionStorage;
    if (storage) {
      storage.removeItem("mavis.student-tour.active.v1");
      storage.removeItem("mavis.studio.step1-focus");
      const keysToDelete: string[] = [];
      for (let i = 0; i < storage.length; i++) {
        const key = storage.key(i);
        if (
          key &&
          (key.startsWith("mavis:list-return-url:") || key.startsWith("mavis:runtime-target:"))
        ) {
          keysToDelete.push(key);
        }
      }
      for (const key of keysToDelete) storage.removeItem(key);
    }
  } catch {
    // Ignore storage errors (private mode / quota).
  }
  if (typeof indexedDB !== "undefined") {
    try {
      const request = indexedDB.open("mavis-studio-evidence", 1);
      request.onupgradeneeded = () => {
        if (!request.result.objectStoreNames.contains("snapshots")) {
          request.result.createObjectStore("snapshots", { keyPath: "id" });
        }
      };
      request.onsuccess = () => {
        const db = request.result;
        try {
          if (db.objectStoreNames.contains("snapshots")) {
            const tx = db.transaction("snapshots", "readwrite");
            tx.objectStore("snapshots").clear();
            tx.oncomplete = () => db.close();
            tx.onerror = () => db.close();
            tx.onabort = () => db.close();
          } else {
            db.close();
          }
        } catch {
          db.close();
        }
      };
    } catch {
      // Ignore IndexedDB errors.
    }
  }
}

export function broadcastAuthEvent(payload: Omit<AuthSyncEvent, "tabId" | "ts">): void {
  if (typeof window === "undefined") return;
  const event: AuthSyncEvent = {
    type: payload.type,
    userId: payload.userId,
    role: payload.role,
    tabId: TAB_ID,
    ts: Date.now(),
  };
  try {
    getChannel()?.postMessage(event);
  } catch {
    // Ignore BroadcastChannel errors.
  }
  try {
    window.localStorage?.setItem(STORAGE_KEY, JSON.stringify(event));
  } catch {
    // Ignore localStorage errors.
  }
}

export function subscribeAuthEvents(listener: (event: AuthSyncEvent) => void): () => void {
  if (typeof window === "undefined") return () => {};
  const deliver = (raw: unknown) => {
    if (!isValidEvent(raw)) return;
    if (raw.tabId === TAB_ID) return;
    const dedupeKey = `${raw.tabId}:${raw.ts}:${raw.type}`;
    if (seenEvents.has(dedupeKey)) return;
    seenEvents.add(dedupeKey);
    if (seenEvents.size > 100) {
      const oldest = seenEvents.values().next().value;
      if (oldest) seenEvents.delete(oldest);
    }
    listener(raw);
  };

  let channel: BroadcastChannel | null = null;
  const onMessage = (event: MessageEvent) => deliver(event.data);
  if (typeof BroadcastChannel !== "undefined") {
    try {
      channel = new BroadcastChannel(CHANNEL_NAME);
      channel.addEventListener("message", onMessage);
    } catch {
      channel = null;
    }
  }

  const onStorage = (event: StorageEvent) => {
    if (event.key !== STORAGE_KEY || !event.newValue) return;
    try {
      deliver(JSON.parse(event.newValue));
    } catch {
      // Ignore malformed payloads.
    }
  };
  window.addEventListener("storage", onStorage);

  return () => {
    if (channel) {
      channel.removeEventListener("message", onMessage);
      channel.close();
    }
    window.removeEventListener("storage", onStorage);
  };
}
