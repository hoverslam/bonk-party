// WebSocket connection to the server that reconnects on its own.

export interface ConnectionHandlers<In> {
  onOpen(): void;
  onMessage(msg: In): void;
  onClose(): void;
}

export class Connection<In extends { t: string }> {
  private ws: WebSocket | null = null;
  private retryDelay = 500;
  private retryTimer = 0;
  private running = false;

  constructor(private readonly handlers: ConnectionHandlers<In>) {}

  get isOpen(): boolean {
    return this.ws?.readyState === WebSocket.OPEN;
  }

  /** Connects, and keeps reconnecting until stop(). */
  start(): void {
    if (this.running) return;
    this.running = true;
    this.retryDelay = 500;
    this.open();
  }

  stop(): void {
    this.running = false;
    clearTimeout(this.retryTimer);
    const ws = this.ws;
    this.ws = null;
    ws?.close();
  }

  send(msg: object): void {
    if (this.isOpen) this.ws!.send(JSON.stringify(msg));
  }

  private open(): void {
    const ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`);
    this.ws = ws;
    ws.onopen = () => {
      this.retryDelay = 500;
      this.handlers.onOpen();
    };
    ws.onmessage = (event) => {
      let msg: unknown;
      try {
        msg = JSON.parse(String(event.data));
      } catch {
        return;
      }
      if (typeof msg === 'object' && msg !== null && typeof (msg as In).t === 'string') this.handlers.onMessage(msg as In);
    };
    ws.onclose = () => {
      if (this.ws !== ws) return; // replaced or stopped
      this.ws = null;
      this.handlers.onClose();
      if (!this.running) return;
      this.retryTimer = window.setTimeout(() => this.open(), this.retryDelay);
      this.retryDelay = Math.min(this.retryDelay * 2, 5000);
    };
  }
}
