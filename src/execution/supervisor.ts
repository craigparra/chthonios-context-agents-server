import { fork, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { parentChannel, type Initial, type Request, type Response } from './protocol.ts';

export type Launcher = () => ChildProcess;
export type Dispatch = (request: Request, signal: AbortSignal) => Promise<Response>;
export type Exit = 'ended' | 'cancelled' | 'launch' | 'worker' | 'protocol' | 'dispatch';

export const launchWorker: Launcher = () => fork(new URL('./worker.ts', import.meta.url), [], {
  env: {}, execArgv: [], stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
});

// The caller owns the attempt deadline and combines it with other cancellation
// sources. Dispatch must commit the finish before returning end.
export async function supervise(
  initial: Initial, dispatch: Dispatch, signal: AbortSignal, launcher: Launcher = launchWorker,
  beforeRelease: () => void = () => {},
): Promise<Exit> {
  if (signal.aborted) return 'cancelled';
  const channel = parentChannel(randomUUID(), initial);
  let init: string;
  try { init = channel.init(); } catch { return 'protocol'; }
  let child: ChildProcess;
  try { child = launcher(); } catch { return 'launch'; }

  const stopped = Promise.withResolvers<Exit>();
  const controller = new AbortController();
  let outcome: Exit | undefined;
  let force: NodeJS.Timeout | undefined;
  let exited = false;
  let disconnected = false;
  const cancel = () => stop('cancelled');

  function stop(exit: Exit, terminal?: string) {
    if (outcome) return;
    outcome = exit;
    signal.removeEventListener('abort', cancel);
    child.off('message', onMessage);
    controller.abort();
    if (exited || !child.pid) return;
    force = setTimeout(() => child.kill('SIGKILL'), 250);
    if (child.connected) {
      try { child.send(terminal ?? channel.cancel(), () => {}); }
      catch { /* The peer may already have gone away. */ }
    }
  }

  function release(raw: string) {
    try { beforeRelease(); } catch { return stop('dispatch'); }
    if (outcome) return;
    if (!child.connected) return stop('worker');
    try { child.send(raw, error => { if (error) stop('worker'); }); }
    catch { stop('worker'); }
  }

  async function onMessage(raw: unknown) {
    if (outcome) return;
    if (!child.connected) return stop('worker');
    let request: Request;
    try { request = channel.receive(raw); } catch { return stop('protocol'); }
    let response: Response;
    try { response = await dispatch(request, controller.signal); } catch { return stop('dispatch'); }
    if (outcome) return;
    try {
      const reply = channel.reply(response);
      if (response.kind === 'end') return stop('ended', reply);
      if (response.kind === 'cancel') return stop('cancelled', reply);
      release(reply);
    } catch { stop('protocol'); }
  }

  function closed() {
    clearTimeout(force);
    stop(child.pid ? 'worker' : 'launch');
    stopped.resolve(outcome!);
  }

  // On Node 24 a parent-side disconnect can omit close. With ignored
  // stdio the only handles to wait for are the process and its IPC pipe.
  function lost() {
    stop('worker');
    if (exited && disconnected) setImmediate(closed);
  }

  child.on('error', () => stop(child.pid ? 'worker' : 'launch'));
  child.once('close', closed);
  child.once('disconnect', () => {
    disconnected = true;
    lost();
  });
  child.once('exit', () => {
    exited = true;
    clearTimeout(force);
    lost();
  });
  child.on('message', onMessage);
  signal.addEventListener('abort', cancel, { once: true });
  if (signal.aborted) cancel();
  else if (child.pid) release(init);
  return stopped.promise;
}
