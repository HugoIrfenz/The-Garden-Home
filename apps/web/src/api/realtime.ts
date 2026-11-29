import type { RealtimeMessage } from '@garden-house/contracts';

export type ConnectionState = 'connecting' | 'connected' | 'disconnected';

export function connectRealtime(
  onMessage: (msg: RealtimeMessage) => void,
  onStatus: (state: ConnectionState) => void
): () => void {
  let ws: WebSocket | null = null;
  let closedByCaller = false;
  let reconnectTimer: number | null = null;

  const connect = () => {
    if (closedByCaller) return;
    onStatus('connecting');
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const url = `${proto}//${window.location.host}/ws`;
    ws = new WebSocket(url);

    ws.onopen = () => {
      onStatus('connected');
    };

    ws.onmessage = (event) => {
      try {
        const msg = JSON.parse(String(event.data)) as RealtimeMessage;
        onMessage(msg);
      } catch {
        // Ignore invalid frame
      }
    };

    ws.onclose = () => {
      onStatus('disconnected');
      if (!closedByCaller) {
        reconnectTimer = window.setTimeout(connect, 1500);
      }
    };
  };

  connect();

  return () => {
    closedByCaller = true;
    if (reconnectTimer !== null) window.clearTimeout(reconnectTimer);
    ws?.close();
  };
}
