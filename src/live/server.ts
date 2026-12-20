import { readFile } from 'node:fs/promises';
import { parseUnique } from '../json.ts';
import { connect } from './chthonios.ts';
import { resolveProfile, type Profile } from './provider.ts';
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
  const config = settings.parse(parseUnique(await readFile(file, 'utf8')));
  const profiles = parseUnique(await readFile(CHTHONIOS_AGENT_PROFILES, 'utf8')) as Record<string, Profile>;
  if (!profiles || !Object.hasOwn(profiles, config.profile)) throw Error('Missing model profile');
  const model = (id: string) => resolveProfile(profiles[config.profile]!, process.env, id);
  model('preflight');
  const store = connect(config.base, CHTHONIOS_AUTHORIZATION);
  const publisher = config.publisher ? connect(config.publisher, CHTHONIOS_PUBLISHER_AUTHORIZATION) : store;
  const access = config.secretary
    ? {
        token: process.env.SECRETARY_TOKEN ?? '',
        store: connect(config.base, process.env.CHTHONIOS_SPEAKER_AUTHORIZATION),
      }
    : undefined;
  const { app, versions } = await triggered(config, AGENT_SENDER_TOKEN, store, publisher, model, access);
  const url = await app.listen({ host: process.env.AGENT_HOST || '127.0.0.1', port: config.port });
  console.log(JSON.stringify({ url, versions, event: config.event }));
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
    /^(Missing or invalid (persona|skill) release|Missing or invalid provider credential|Missing model profile|Separate Secretary credential required|Supply a settings file, CHTHONIOS_AGENT_PROFILES and AGENT_SENDER_TOKEN)$/.test(
      error.message
    )
      ? error.message
      : 'Check settings, service access, provider profile and listener port';
  console.error(message);
  process.exitCode = 1;
}
