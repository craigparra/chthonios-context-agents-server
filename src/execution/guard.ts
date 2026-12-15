import type { ExecutionService, Handle } from './admission.ts';
import type { Action, Report, Ticket } from './journal.ts';

export type DispatchEffect = <T>(effect: () => T) => T;

export function guard(service: ExecutionService, supervisor: AbortSignal) {
  function check(handle: Handle) {
    supervisor.throwIfAborted();
    service.check(handle);
  }

  // Adapters with asynchronous setup must call dispatch at the actual read or send.
  async function deferred<T>(
    handle: Handle, requested: Action,
    prepare: (signal: AbortSignal, dispatch: DispatchEffect) => Promise<T>,
    report?: (value: T) => Report,
  ): Promise<T> {
    check(handle);
    const action = structuredClone(requested);
    const signal = AbortSignal.any([supervisor, service.signal(handle)]);
    let closed = false;
    let ticket: Ticket | undefined;
    const dispatch: DispatchEffect = effect => {
      if (closed || ticket) throw Error('Duplicate dispatch');
      signal.throwIfAborted();
      ticket = service.begin(handle, action);
      return effect();
    };

    // Give a cancelling adapter one event-loop turn to report measured use.
    // The supervisor can still settle an unresponsive call at its full bound.
    const stop = Promise.withResolvers<never>();
    const cancel = () => setImmediate(() => {
      if (!closed) stop.reject(Error('Cancelled'));
    });
    signal.addEventListener('abort', cancel, { once: true });
    const fallback = action.maximum === 0 ? 0 : 'unknown';
    let measurement: Report = { cost: fallback };
    try {
      const response = prepare(signal, dispatch).then(value => {
        if (closed && ticket && fallback === 'unknown') {
          const cost = report?.(value).cost;
          if (cost !== undefined && cost !== 'unknown') {
            service.appendMeasurement(ticket, { id: 'late-adapter', cost });
          }
        }
        return value;
      });
      const value = await Promise.race([response, stop.promise]);
      if (!ticket) throw Error('Missing dispatch');
      measurement = report?.(value) ?? measurement;
      check(handle);
      if (measurement.failure !== undefined ||
          (measurement.cost !== 'unknown' && measurement.cost > action.maximum)) throw Error('Action failed');
      service.complete(ticket, measurement);
      return value;
    } catch (error) {
      if (ticket) {
        service.complete(ticket, {
          ...measurement, delivered: undefined,
          failure: measurement.failure ?? (signal.aborted ? 'cancelled' : 'adapter'),
        });
      }
      throw error;
    } finally {
      closed = true;
      signal.removeEventListener('abort', cancel);
    }
  }

  function guarded<T>(
    handle: Handle, action: Action, invoke: (signal: AbortSignal) => Promise<T>, report?: (value: T) => Report,
  ): Promise<T> {
    return deferred(handle, action, (signal, dispatch) => dispatch(() => invoke(signal)), report);
  }

  return { check, guarded, deferred };
}
