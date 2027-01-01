/**
 * Nexora Launcher — Android WebView NativeBridge Adapter.
 *
 * Keeps the React/TypeScript UI as the SINGLE source of truth for both
 * Web Preview and the Android APK.
 *
 * - In Web Preview / desktop browsers (`window.NexoraAndroid` absent):
 *   this module is a complete no-op; `fetch` and `EventSource` talk directly
 *   to the Express server (`server.ts`).
 * - Inside the Android APK WebView (`window.NexoraAndroid` present):
 *   all `/api/*` `fetch()` calls and `/api/.../stream` `EventSource` streams
 *   are transparently routed to Kotlin (`NexoraWebBridge.kt`), which runs the
 *   real Java Minecraft Engine, DownloadFirstQueueManager, JavaRuntimeManager,
 *   JavaInstanceManager, JavaContentManager, ModrinthBrowseClient,
 *   LoaderCatalogClient, ControlLayoutManager, StorageManager, NativeBridge
 *   (JNI `libnexora_renderer.so`), and isolated `:game` process (`GameActivity`).
 */

export interface NexoraAndroidBridge {
  invokeApi(
    requestId: string,
    method: string,
    pathWithQuery: string,
    bodyText: string,
    headersJson: string
  ): void;
  subscribeStream(streamId: string, pathWithQuery: string): void;
  unsubscribeStream(streamId: string): void;
  openExternalUrl(url: string): boolean;
  getDeviceInfo(): string;
  requestPermissions(): void;
  notifyUiReady(): void;
  sendInputEvent?: (payloadJson: string) => void;
}

export interface AndroidApiResponsePayload {
  status: number;
  contentType?: string;
  body: string;
  isBase64?: boolean;
  headers?: Record<string, string>;
}

export interface AndroidDeviceInfo {
  platform: 'android';
  abi: string;
  supportedAbis: string[];
  androidVersion: string;
  sdkInt: number;
  appVersion: string;
  packageName: string;
  nativeReady: boolean;
  nativeLoadError: string | null;
}

declare global {
  interface Window {
    NexoraAndroid?: NexoraAndroidBridge;
    __nexoraOnApiResponse?: (requestId: string, payloadJson: string) => void;
    __nexoraOnStreamEvent?: (streamId: string, eventJson: string) => void;
    __nexoraOnStreamError?: (streamId: string, errorMessage: string) => void;
    __nexoraApplySafeInsets?: (topPx: number, rightPx: number, bottomPx: number, leftPx: number) => void;
    __nexoraOnBackPressed?: () => boolean;
    __nexoraOnGameProcessEvent?: (eventJson: string) => void;
  }
}

interface PendingRequest {
  resolve: (res: Response) => void;
  reject: (err: Error) => void;
  timer: number;
}

type StreamListener = {
  onmessage: ((ev: MessageEvent) => void) | null;
  onerror: ((ev: Event) => void) | null;
  onopen: ((ev: Event) => void) | null;
  listeners: Map<string, Set<EventListenerOrEventListenerObject>>;
  readyState: number;
  dispatch: (type: string, data?: string) => void;
};

const ASSET_HOST = 'appassets.nexora.local';
const REQUEST_TIMEOUT_MS = 90_000;

let bridgeInstalled = false;
let requestCounter = 0;
let streamCounter = 0;

const pendingRequests = new Map<string, PendingRequest>();
const activeStreams = new Map<string, StreamListener>();

export function isAndroidBridgeAvailable(): boolean {
  return typeof window !== 'undefined' && typeof window.NexoraAndroid?.invokeApi === 'function';
}

export function getAndroidDeviceInfo(): AndroidDeviceInfo | null {
  if (!isAndroidBridgeAvailable()) return null;
  try {
    const raw = window.NexoraAndroid!.getDeviceInfo();
    return JSON.parse(raw) as AndroidDeviceInfo;
  } catch {
    return null;
  }
}

export function openAndroidExternalUrl(url: string): boolean {
  if (!isAndroidBridgeAvailable()) return false;
  try {
    return window.NexoraAndroid!.openExternalUrl(url);
  } catch {
    return false;
  }
}

export function requestAndroidPermissions(): void {
  if (!isAndroidBridgeAvailable()) return;
  try {
    window.NexoraAndroid!.requestPermissions();
  } catch {
    // ignore
  }
}

function resolveApiPath(input: RequestInfo | URL): string | null {
  let rawUrl = '';
  if (typeof input === 'string') {
    rawUrl = input;
  } else if (input instanceof URL) {
    rawUrl = input.toString();
  } else if (input && typeof input === 'object' && 'url' in input) {
    rawUrl = input.url;
  }
  if (!rawUrl) return null;

  if (rawUrl.startsWith('/api/')) {
    return rawUrl;
  }
  if (rawUrl.startsWith('./api/')) {
    return rawUrl.slice(1);
  }
  try {
    const parsed = new URL(rawUrl, window.location.href);
    if (
      (parsed.hostname === ASSET_HOST || parsed.origin === window.location.origin) &&
      parsed.pathname.startsWith('/api/')
    ) {
      return `${parsed.pathname}${parsed.search}`;
    }
  } catch {
    return null;
  }
  return null;
}

function uint8ToBase64(bytes: Uint8Array): string {
  const chunkSize = 0x8000;
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += chunkSize) {
    parts.push(String.fromCharCode(...bytes.subarray(i, i + chunkSize)));
  }
  return btoa(parts.join(''));
}

function base64ToUint8(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

async function serializeBodyAndHeaders(
  input: RequestInfo | URL,
  init?: RequestInit
): Promise<{ method: string; bodyText: string; headers: Record<string, string> }> {
  const headers: Record<string, string> = {};
  const copyHeaders = (h?: HeadersInit) => {
    if (!h) return;
    new Headers(h).forEach((value, key) => {
      headers[key.toLowerCase()] = value;
    });
  };

  if (input instanceof Request) {
    copyHeaders(input.headers);
  }
  copyHeaders(init?.headers);

  const method = (init?.method || (input instanceof Request ? input.method : 'GET')).toUpperCase();
  const body = init?.body;

  if (body == null) {
    if (input instanceof Request && method !== 'GET' && method !== 'HEAD') {
      try {
        const text = await input.clone().text();
        return { method, bodyText: text, headers };
      } catch {
        return { method, bodyText: '', headers };
      }
    }
    return { method, bodyText: '', headers };
  }

  if (typeof body === 'string') {
    return { method, bodyText: body, headers };
  }
  if (body instanceof URLSearchParams) {
    if (!headers['content-type']) {
      headers['content-type'] = 'application/x-www-form-urlencoded;charset=UTF-8';
    }
    return { method, bodyText: body.toString(), headers };
  }
  if (body instanceof Blob) {
    const ab = await body.arrayBuffer();
    if (body.type && !headers['content-type']) {
      headers['content-type'] = body.type;
    }
    headers['x-nexora-body-encoding'] = 'base64';
    return { method, bodyText: uint8ToBase64(new Uint8Array(ab)), headers };
  }
  if (body instanceof ArrayBuffer) {
    headers['x-nexora-body-encoding'] = 'base64';
    return { method, bodyText: uint8ToBase64(new Uint8Array(body)), headers };
  }
  if (ArrayBuffer.isView(body)) {
    const bytes = new Uint8Array(body.buffer, body.byteOffset, body.byteLength);
    headers['x-nexora-body-encoding'] = 'base64';
    return { method, bodyText: uint8ToBase64(bytes), headers };
  }
  if (body instanceof FormData) {
    const entries: Record<string, unknown> = {};
    for (const [key, val] of body.entries()) {
      if (typeof val === 'string') {
        entries[key] = val;
      } else {
        const ab = await val.arrayBuffer();
        entries[key] = {
          fileName: val.name || 'upload.bin',
          mimeType: val.type || 'application/octet-stream',
          base64: uint8ToBase64(new Uint8Array(ab)),
        };
      }
    }
    headers['content-type'] = 'application/json';
    headers['x-nexora-body-encoding'] = 'formdata-json';
    return { method, bodyText: JSON.stringify(entries), headers };
  }
  return { method, bodyText: String(body), headers };
}

class AndroidBridgeEventSource {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSED = 2;

  readonly CONNECTING = 0;
  readonly OPEN = 1;
  readonly CLOSED = 2;

  readonly url: string;
  readonly withCredentials = false;
  readyState = AndroidBridgeEventSource.CONNECTING;

  onopen: ((ev: Event) => void) | null = null;
  onmessage: ((ev: MessageEvent) => void) | null = null;
  onerror: ((ev: Event) => void) | null = null;

  private readonly streamId: string;
  private readonly listeners = new Map<string, Set<EventListenerOrEventListenerObject>>();
  private readonly entry: StreamListener;

  constructor(url: string | URL) {
    this.url = url.toString();
    this.streamId = `sse_${Date.now()}_${++streamCounter}`;

    this.entry = {
      onmessage: null,
      onerror: null,
      onopen: null,
      listeners: this.listeners,
      readyState: this.readyState,
      dispatch: (type: string, data?: string) => this.dispatchBridgeEvent(type, data),
    };
    activeStreams.set(this.streamId, this.entry);

    const apiPath = resolveApiPath(this.url) || this.url;
    window.setTimeout(() => {
      if (this.readyState === AndroidBridgeEventSource.CLOSED) return;
      this.readyState = AndroidBridgeEventSource.OPEN;
      this.entry.readyState = this.readyState;
      this.dispatchBridgeEvent('open');
      try {
        window.NexoraAndroid?.subscribeStream(this.streamId, apiPath);
      } catch {
        this.dispatchBridgeEvent('error');
      }
    }, 0);
  }

  private dispatchBridgeEvent(type: string, data?: string): void {
    if (this.readyState === AndroidBridgeEventSource.CLOSED) return;
    const ev =
      type === 'message'
        ? new MessageEvent('message', { data: data ?? '', origin: window.location.origin })
        : new Event(type);

    if (type === 'open' && this.onopen) this.onopen(ev);
    if (type === 'message' && this.onmessage) this.onmessage(ev as MessageEvent);
    if (type === 'error' && this.onerror) this.onerror(ev);

    const set = this.listeners.get(type);
    if (set) {
      set.forEach((listener) => {
        if (typeof listener === 'function') {
          listener.call(this, ev);
        } else {
          listener.handleEvent(ev);
        }
      });
    }
  }

  addEventListener(type: string, listener: EventListenerOrEventListenerObject): void {
    let set = this.listeners.get(type);
    if (!set) {
      set = new Set();
      this.listeners.set(type, set);
    }
    set.add(listener);
  }

  removeEventListener(type: string, listener: EventListenerOrEventListenerObject): void {
    this.listeners.get(type)?.delete(listener);
  }

  dispatchEvent(event: Event): boolean {
    this.dispatchBridgeEvent(event.type);
    return true;
  }

  close(): void {
    if (this.readyState === AndroidBridgeEventSource.CLOSED) return;
    this.readyState = AndroidBridgeEventSource.CLOSED;
    this.entry.readyState = this.readyState;
    activeStreams.delete(this.streamId);
    try {
      window.NexoraAndroid?.unsubscribeStream(this.streamId);
    } catch {
      // ignore
    }
  }
}

export function installAndroidBridgeAdapter(): void {
  if (bridgeInstalled || typeof window === 'undefined') return;
  bridgeInstalled = true;

  // Apply Android hardware display cutout safe-area insets without altering web layout
  window.__nexoraApplySafeInsets = (topPx: number, rightPx: number, bottomPx: number, leftPx: number) => {
    const root = document.documentElement;
    root.style.setProperty('--nx-safe-top', `${Math.max(0, Math.round(topPx))}px`);
    root.style.setProperty('--nx-safe-right', `${Math.max(0, Math.round(rightPx))}px`);
    root.style.setProperty('--nx-safe-bottom', `${Math.max(0, Math.round(bottomPx))}px`);
    root.style.setProperty('--nx-safe-left', `${Math.max(0, Math.round(leftPx))}px`);
  };

  // Delegate Android hardware Back to close React modals/drawers first
  window.__nexoraOnBackPressed = (): boolean => {
    const hasOpenModal = Boolean(
      document.querySelector('[role="dialog"], .xora-modal-backdrop, .xora-setup-overlay, [data-nexora-modal="open"]')
    );
    if (hasOpenModal) {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      return true;
    }
    return false;
  };

  if (!isAndroidBridgeAvailable()) {
    return;
  }

  document.documentElement.dataset.nexoraPlatform = 'android';

  // Callback invoked by Kotlin on main thread when an API request finishes
  window.__nexoraOnApiResponse = (requestId: string, payloadJson: string) => {
    const pending = pendingRequests.get(requestId);
    if (!pending) return;
    pendingRequests.delete(requestId);
    window.clearTimeout(pending.timer);

    try {
      const parsed = JSON.parse(payloadJson) as AndroidApiResponsePayload;
      const status = typeof parsed.status === 'number' ? parsed.status : 500;
      const contentType = parsed.contentType || 'application/json; charset=utf-8';
      const respHeaders = new Headers({ 'content-type': contentType });
      if (parsed.headers && typeof parsed.headers === 'object') {
        for (const [k, v] of Object.entries(parsed.headers)) {
          if (typeof v === 'string') respHeaders.set(k, v);
        }
      }
      if (status === 204 || status === 304) {
        pending.resolve(new Response(null, { status, headers: respHeaders }));
        return;
      }
      if (parsed.isBase64) {
        const bytes = base64ToUint8(parsed.body || '');
        const ab = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
        pending.resolve(new Response(ab, { status, headers: respHeaders }));
        return;
      }
      pending.resolve(new Response(parsed.body ?? '', { status, headers: respHeaders }));
    } catch (err) {
      pending.resolve(
        new Response(
          JSON.stringify({ error: err instanceof Error ? err.message : 'Invalid NativeBridge response' }),
          { status: 500, headers: { 'content-type': 'application/json; charset=utf-8' } }
        )
      );
    }
  };

  // Callback invoked by Kotlin for SSE stream updates (setup queue, version downloads)
  window.__nexoraOnStreamEvent = (streamId: string, eventJson: string) => {
    const stream = activeStreams.get(streamId);
    if (!stream || stream.readyState === AndroidBridgeEventSource.CLOSED) return;
    stream.dispatch('message', eventJson);
  };

  window.__nexoraOnStreamError = (streamId: string) => {
    const stream = activeStreams.get(streamId);
    if (!stream || stream.readyState === AndroidBridgeEventSource.CLOSED) return;
    stream.dispatch('error');
  };

  window.__nexoraOnGameProcessEvent = (eventJson: string) => {
    try {
      const detail = JSON.parse(eventJson);
      window.dispatchEvent(new CustomEvent('nexora:game-process', { detail }));
    } catch {
      // ignore malformed event
    }
  };

  // Patch window.fetch strictly for /api/* calls
  const nativeFetch = window.fetch.bind(window);
  window.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const apiPath = resolveApiPath(input);
    if (!apiPath) {
      return nativeFetch(input, init);
    }

    const { method, bodyText, headers } = await serializeBodyAndHeaders(input, init);
    const requestId = `req_${Date.now()}_${++requestCounter}`;

    return new Promise<Response>((resolve, reject) => {
      const timer = window.setTimeout(() => {
        pendingRequests.delete(requestId);
        resolve(
          new Response(
            JSON.stringify({ error: `Permintaan native Android timeout untuk ${method} ${apiPath}` }),
            { status: 504, headers: { 'content-type': 'application/json; charset=utf-8' } }
          )
        );
      }, REQUEST_TIMEOUT_MS);

      pendingRequests.set(requestId, { resolve, reject, timer });

      if (init?.signal) {
        if (init.signal.aborted) {
          window.clearTimeout(timer);
          pendingRequests.delete(requestId);
          reject(new DOMException('The operation was aborted.', 'AbortError'));
          return;
        }
        init.signal.addEventListener(
          'abort',
          () => {
            if (!pendingRequests.has(requestId)) return;
            window.clearTimeout(timer);
            pendingRequests.delete(requestId);
            reject(new DOMException('The operation was aborted.', 'AbortError'));
          },
          { once: true }
        );
      }

      try {
        window.NexoraAndroid!.invokeApi(requestId, method, apiPath, bodyText, JSON.stringify(headers));
      } catch (err) {
        window.clearTimeout(timer);
        pendingRequests.delete(requestId);
        resolve(
          new Response(
            JSON.stringify({ error: err instanceof Error ? err.message : 'NativeBridge invocation failed' }),
            { status: 500, headers: { 'content-type': 'application/json; charset=utf-8' } }
          )
        );
      }
    });
  };

  // Patch window.EventSource strictly for /api/* SSE streams
  const NativeEventSource = window.EventSource;
  window.EventSource = function (url: string | URL, eventSourceInitDict?: EventSourceInit): EventSource {
    const apiPath = resolveApiPath(url);
    if (apiPath) {
      return new AndroidBridgeEventSource(apiPath) as unknown as EventSource;
    }
    return new NativeEventSource(url, eventSourceInitDict);
  } as unknown as typeof EventSource;

  try {
    window.NexoraAndroid!.notifyUiReady();
  } catch {
    // ignore
  }
}
