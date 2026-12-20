import { readFile } from 'node:fs/promises';
import { z } from 'zod';
import { parseUnique } from '../json.ts';
import { connect } from './chthonios.ts';
import { resolveProfile, type Profile } from './provider.ts';
import { taskServer, taskSettings } from './tasks.ts';
import { settings, triggered } from './triggered.ts';

async function start() {
  const {
    CHTHONIOS_AGENT_PROFILES,
    AGENT_SENDER_TOKEN,
    CHTHONIOS_AUTHORIZATION,
    CHTHONIOS_PUBLISHER_AUTHORIZATION,
  } = process.env;
  const file = process.argv[2];
  if (!file || !CHTHONIOS_AGENT_PROFILES || !AGENT_SENDER_TOKEN)
    throw Error('Supply a settings file, CHTHONIOS_AGENT_PROFILES and AGENT_SENDER_TOKEN');
  const raw = z.record(z.string(), z.unknown()).parse(parseUnique(await readFile(file, 'utf8')));
  // Named tasks, or the earlier demonstration with one preconfigured ingest Event.
  const tasks = 'requests' in raw ? taskSettings.parse(raw) : undefined;
  const config = tasks ?? settings.parse(raw);
  const profiles = parseUnique(await readFile(CHTHONIOS_AGENT_PROFILES, 'utf8')) as Record<string, Profile>;
  if (!profiles || !Object.hasOwn(profiles, config.profile)) throw Error('Missing model profile');
  const model = (id: string) => resolveProfile(profiles[config.profile]!, process.env, id);
  model('preflight');
  const store = connect(config.base, CHTHONIOS_AUTHORIZATION);
  const publisher = config.publisher ? connect(config.publisher, CHTHONIOS_PUBLISHER_AUTHORIZATION) : store;
  const { app, ...started } = tasks
    ? { ...taskServer(tasks, AGENT_SENDER_TOKEN, store, publisher, model), requests: tasks.requests }
    : await triggered(settings.parse(raw), AGENT_SENDER_TOKEN, store, publisher, model);
  const url = await app.listen({ host: process.env.AGENT_HOST || '127.0.0.1', port: config.port });
  console.log(JSON.stringify({ url, ...started }));
  const close = () => {
    void app.close().catch(() => {
      process.exitCode = 1;
    });
  };
  process.once('SIGTERM', close);
  process.once('SIGINT', close);
}
try {
  await start();
} catch (error) {
  const message =
    error instanceof Error &&
    /^(Missing or invalid (persona|skill) release|Missing or invalid provider credential|Missing model profile|Supply a settings file, CHTHONIOS_AGENT_PROFILES and AGENT_SENDER_TOKEN)$/.test(
      error.message
    )
      ? error.message
      : 'Check settings, service access, provider profile and listener port';
  console.error(message);
  process.exitCode = 1;
}
