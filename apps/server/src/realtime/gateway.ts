import type { Server as HttpServer } from 'node:http';
import { WebSocketServer, WebSocket } from 'ws';
import type { RealtimeMessage } from '@garden-house/contracts';
import type { SimulationRuntime } from '../simulation/runtime.js';

export function attachRealtimeGateway(
  server: HttpServer,
  runtime: SimulationRuntime
): { close: () => Promise<void> } {
  const wss = new WebSocketServer({ server, path: '/ws' });
  let connectSeq = 0;

  const unsubscribe = runtime.subscribe((msg: RealtimeMessage) => {
    const encoded = JSON.stringify(msg);
    for (const client of wss.clients) {
      if (client.readyState === WebSocket.OPEN) {
        if (client.bufferedAmount > 512 * 1024) {
          client.close(1013, 'Slow consumer, please resync');
          continue;
        }
        client.send(encoded);
      }
    }
  });

  wss.on('connection', (ws) => {
    const snapshotMsg: RealtimeMessage = {
      type: 'world.snapshot',
      serverVersion: '0.1.0',
      protocolVersion: 1,
      sequence: ++connectSeq,
      payload: runtime.getSnapshot(),
    };
    ws.send(JSON.stringify(snapshotMsg));

    ws.on('message', (raw) => {
      try {
        const parsed = JSON.parse(String(raw)) as { type?: string };
        if (parsed.type === 'resync') {
          ws.send(
            JSON.stringify({
              type: 'world.snapshot',
              serverVersion: '0.1.0',
              protocolVersion: 1,
              sequence: ++connectSeq,
              payload: runtime.getSnapshot(),
            } satisfies RealtimeMessage)
          );
        }
      } catch {
        // Ignore malformed client frames
      }
    });
  });

  return {
    close: async () => {
      unsubscribe();
      for (const client of wss.clients) {
        client.close(1001, 'Server shutting down');
      }
      await new Promise<void>((resolve) => {
        wss.close(() => resolve());
      });
    },
  };
}
