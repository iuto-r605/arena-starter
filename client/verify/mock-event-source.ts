// Faux EventSource pour les tests : on contrôle à la main l'ouverture,
// les événements reçus et les erreurs, et on vérifie la fermeture.
import { act } from '@testing-library/react';

type Listener = (ev: MessageEvent) => void;

export class MockEventSource {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSED = 2;
  static instances: MockEventSource[] = [];

  static reset(): void {
    MockEventSource.instances = [];
  }

  /** Flux ouverts (et pas encore fermés) dont l'URL se termine par `suffix`. */
  static openOn(suffix: string): MockEventSource[] {
    return MockEventSource.instances.filter((s) => s.url.endsWith(suffix) && !s.closed);
  }

  readonly url: string;
  readyState = MockEventSource.CONNECTING;
  closed = false;
  onopen: ((ev: Event) => void) | null = null;
  onerror: ((ev: Event) => void) | null = null;
  onmessage: Listener | null = null;
  private listeners = new Map<string, Set<Listener>>();

  constructor(url: string | URL) {
    this.url = String(url);
    MockEventSource.instances.push(this);
  }

  addEventListener(type: string, listener: Listener): void {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type)!.add(listener);
  }

  removeEventListener(type: string, listener: Listener): void {
    this.listeners.get(type)?.delete(listener);
  }

  close(): void {
    this.closed = true;
    this.readyState = MockEventSource.CLOSED;
  }

  // --- pilotage depuis les tests ---
  simulateOpen(): void {
    act(() => {
      this.readyState = MockEventSource.OPEN;
      const ev = new Event('open');
      this.onopen?.(ev);
      this.listeners.get('open')?.forEach((l) => l(ev as MessageEvent));
    });
  }

  simulateError(): void {
    act(() => {
      const ev = new Event('error');
      this.onerror?.(ev);
      this.listeners.get('error')?.forEach((l) => l(ev as MessageEvent));
    });
  }

  /** Envoie un événement SSE nommé (comme `event: leaderboard` côté serveur). */
  emit(type: string, data: unknown): void {
    act(() => {
      if (this.closed) return; // un flux fermé ne reçoit plus rien
      const ev = new MessageEvent(type, { data: JSON.stringify(data) });
      this.listeners.get(type)?.forEach((l) => l(ev));
      if (type === 'message') this.onmessage?.(ev);
    });
  }
}
