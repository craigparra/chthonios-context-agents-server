import { runLoop } from './loop.ts';
import { childChannel, type Response } from './protocol.ts';

let channel: ReturnType<typeof childChannel> | undefined;
let pending: ((reply: Response) => void) | undefined;
let closed = false;

function close(failed = false) {
  if (closed) return;
  closed = true;
  if (failed) process.exitCode = 1;
  pending?.({ kind: 'cancel' });
  pending = undefined;
  if (process.connected) process.disconnect();
}

process.on('disconnect', () => close());
process.on('error', () => close(true));
process.on('message', raw => {
  if (closed) return;
  try {
    if (!channel) {
      const peer = channel = childChannel(raw);
      void runLoop(peer.initial, request => new Promise<Response>((resolve, reject) => {
        if (closed || pending || !process.connected || !process.send) throw Error('Worker disconnected');
        pending = resolve;
        process.send(peer.request(request), error => { if (error) reject(error); });
      })).then(() => close(), () => close(true));
      return;
    }
    const response = channel.receive(raw);
    if (response.kind === 'cancel') return close();
    if (!pending) return close(true);
    pending(response);
    pending = undefined;
  } catch {
    close(true);
  }
});
