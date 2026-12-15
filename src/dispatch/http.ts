import Fastify, { type FastifyInstance } from 'fastify';
import type { Dispatcher } from './dispatcher.ts';
import { InputError, readPublication, type Verify } from './publication.ts';

export function eventApp(
  verify: Verify, sink: Pick<Dispatcher, 'accept' | 'invalid'>, bodyBytes: number,
): FastifyInstance {
  const app = Fastify({ logger: false, bodyLimit: bodyBytes });
  // Keep Node's header byte limit, but never truncate a late duplicate by count.
  app.server.maxHeadersCount = 0;
  // readPublication validates the original media type, charset and JSON bytes.
  app.removeAllContentTypeParsers();
  app.addContentTypeParser('*', { parseAs: 'buffer' }, (_request, body, done) => done(null, body));
  app.setErrorHandler((error, _request, reply) => {
    sink.invalid();
    const status = error instanceof InputError ? error.status
      : error instanceof Fastify.errorCodes.FST_ERR_CTP_BODY_TOO_LARGE ? 413 : 400;
    reply.code(status).send();
  });
  app.post<{ Body: Buffer }>('/events', (request, reply) => {
    sink.accept(readPublication(request.raw.rawHeaders, request.body, verify));
    reply.code(202).send();
  });
  return app;
}
