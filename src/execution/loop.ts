import { nextRequest, type Initial, type Request, type Response } from './protocol.ts';

export type Exchange = (request: Request) => Promise<Response>;

export async function runLoop(initial: Initial, exchange: Exchange): Promise<void> {
  const history: { request: Request; response: Response }[] = [];
  let request: Request | undefined = { kind: 'turn' };
  while (request) {
    const response = await exchange(request);
    history.push({ request, response });
    request = nextRequest(initial, request, response);
  }
}
