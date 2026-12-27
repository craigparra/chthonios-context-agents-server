// Calls the toolkit's tools through its MCP server, which runs as a child process over stdio. The agent server holds no
// task logic: a route names a kit tool, and this is how the agent server calls it.
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

// The tool refused, or the call failed: the kit stopped, timed out or answered with something that isn't JSON.
export class ToolError extends Error {}

export interface Kit {
  // timeout is in milliseconds. Without it, a call may take 60 seconds.
  call(tool: string, args: Record<string, unknown>, signal: AbortSignal, timeout?: number): Promise<unknown>;
  close(): Promise<void>;
}

const TIMEOUT = 60_000;

// Settings the toolkit reads from its own environment, handed on by name when they are set. The agent server reads
// none of them.
const PASSED = ['FLOW_DELIVER_REMOTE', 'FLOW_DELIVER_SSH_KEY', 'FLOW_DELIVER_KNOWN_HOSTS', 'FLOW_DELIVER_AUTHOR_NAME',
  'FLOW_DELIVER_AUTHOR_EMAIL', 'FLOW_JUDGE_IMAGES'];

// What the toolkit's process is given, besides PATH and the few variables every child process inherits: its configuration file, a home, the Chthonios
// server's authorization and the settings above. Nothing else of the agent server's environment reaches it.
export function kitEnv(env: NodeJS.ProcessEnv, config: string): Record<string, string> {
  const out: Record<string, string> = { CHTHONIOS_MCP_CONFIG: config, HOME: env.HOME || '/tmp' };
  for (const key of ['CHTHONIOS_AUTHORIZATION', ...PASSED]) if (env[key]) out[key] = env[key];
  return out;
}

export function kitClient(command: string, args: string[], env: Record<string, string>): Kit {
  let open: Promise<Client> | undefined;
  // How many calls each client has in flight, and the clients that take no new call.
  const flying = new Map<Promise<Client>, number>();
  const retired = new Set<Promise<Client>>();

  const end = async (client: Promise<Client>) => {
    retired.delete(client);
    flying.delete(client);
    await (await client.catch(() => undefined))?.close().catch(() => undefined);
  };

  // Takes the client out of use, so the next call starts a new child process. It closes once its last call has
  // settled: closing it sooner would fail every other call it still has in flight.
  const retire = async (client?: Promise<Client>) => {
    if (!client) return;
    if (open === client) open = undefined;
    if (flying.get(client)) retired.add(client);
    else await end(client);
  };

  const connect = () => {
    if (open) return open;
    const transport = new StdioClientTransport({ command, args, env: { PATH: process.env.PATH ?? '', ...env }, stderr: 'ignore' });
    const client = new Client({ name: 'chthonios-context-agents-server', version: '0' });
    const started: Promise<Client> = client.connect(transport).then(() => client);
    client.onclose = () => void retire(started);
    open = started;
    return started;
  };

  return {
    async call(tool, input, signal, timeout = TIMEOUT) {
      const using = connect();
      flying.set(using, (flying.get(using) ?? 0) + 1);
      let result;
      let failed: Error | undefined;
      try {
        const client = await using;
        result = await client.callTool({ name: tool, arguments: input }, undefined, { signal, timeout });
      } catch (e) {
        failed = e as Error;
      }
      flying.set(using, flying.get(using)! - 1);
      if (failed) await retire(using);
      else if (!flying.get(using) && retired.has(using)) await end(using);
      if (failed || !result) throw new ToolError(`${tool}: ${failed?.message}`);
      const text = (result.content as { type: string; text?: string }[] | undefined)?.find((c) => c.type === 'text')?.text;
      let value: unknown;
      try {
        value = JSON.parse(text ?? '');
      } catch {
        throw new ToolError(`${tool} answered with something that isn't JSON`);
      }
      if (result.isError) {
        const message = (value as { error?: unknown })?.error;
        throw new ToolError(typeof message === 'string' ? message : `${tool} failed`);
      }
      return value;
    },
    async close() {
      await Promise.all([...new Set([...retired, ...(open ? [open] : [])])].map((client) => {
        if (open === client) open = undefined;
        return end(client);
      }));
    },
  };
}
