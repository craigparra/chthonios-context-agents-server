// Reads AgentRoutes, the catalogue of tasks kept on the Chthonios server. A route says which kit tool prepares a
// request's input, which skill a model enacts on it, and what the agent server writes back. The agent server knows no
// task by name: it does what the one route that matches a request says.
import { z } from 'zod';

export const AGENT = 'agent.chthonios.org/v1';

// A request that fails for a stated reason. The result Event says which stage failed, and why.
export class Failure extends Error {
  constructor(stage: string, options?: { cause?: unknown; detail?: string }) {
    super(stage, options);
    this.detail = options?.detail;
  }
  detail?: string;
}

// What a request may carry, besides its task.
export const INPUTS = ['text', 'refs'] as const;
export type Input = (typeof INPUTS)[number];
export type Take = { input: Input; optional: boolean };

export type Route = {
  name: string;
  task: string;
  takes?: Take[];
  refKinds?: string[];
  praxis?: string;
  tool?: string;
  args: Record<string, string>;
  skill?: string;
  persona?: string;
  profile?: string;
  emit: 'result' | 'record' | 'requests';
  record?: string; // the kit tool that turns the answer into the resource to store
  timeout?: number; // how long the tool may run, in seconds
};

const name = z.string().min(1).max(253);
const named = z.object({ name });
// Whole seconds. The kind stores a literal, so a number may arrive as its digits.
const seconds = z.union([z.number(), z.string().regex(/^[1-9][0-9]{0,3}$/).transform(Number)]).pipe(z.number().int().min(1).max(3600));
const shape = z.object({
  metadata: z.object({ name, labels: z.record(z.string(), z.unknown()).optional() }),
  spec: z.object({
    agent: z.object({
      task: name,
      takes: z.union([name, z.array(name).nonempty()]).optional(),
      refKinds: z.union([name, z.array(name).nonempty()]).optional(),
      tool: name.optional(),
      args: z.string().optional(),
      skill: named.optional(),
      persona: named.optional(),
      profile: name.optional(),
      emit: z.enum(['result', 'record', 'requests']),
      record: name.optional(),
      timeout: seconds.optional(),
    }),
  }),
});
const argsShape = z.record(z.string(), z.string().regex(/^[A-Za-z0-9_-]+(\.[A-Za-z0-9_-]+)*$/));

// Throws if the resource isn't a usable route.
export function parseRoute(resource: unknown): Route {
  const { metadata, spec } = shape.parse(resource);
  const a = spec.agent;
  if (!a.tool && !a.skill) throw Error(`Route ${metadata.name} needs a tool or a skill`);
  if ((a.emit === 'record') !== (a.record !== undefined)) throw Error(`Route ${metadata.name} needs both emit: record and a record tool, or neither`);
  if (a.record && !a.skill) throw Error(`Route ${metadata.name} needs a skill whose answer it records`);
  return {
    name: metadata.name,
    task: a.task,
    ...(a.takes !== undefined && { takes: [a.takes].flat().map((t) => take(metadata.name, t)) }),
    ...(a.refKinds !== undefined && { refKinds: [a.refKinds].flat() }),
    ...(typeof metadata.labels?.praxis === 'string' && { praxis: metadata.labels.praxis }),
    ...(a.tool && { tool: a.tool }),
    args: a.args ? argsShape.parse(JSON.parse(a.args)) : {},
    ...(a.skill && { skill: a.skill.name }),
    ...(a.persona && { persona: a.persona.name }),
    ...(a.profile && { profile: a.profile }),
    emit: a.emit,
    ...(a.record && { record: a.record }),
    ...(a.timeout !== undefined && { timeout: a.timeout }),
  };
}

// An input a route takes, with ? when it is optional.
function take(route: string, value: string): Take {
  const input = value.replace(/\?$/, '');
  if (!(INPUTS as readonly string[]).includes(input)) throw Error(`Route ${route} takes an unknown input ${value}`);
  return { input: input as Input, optional: value.endsWith('?') };
}

export function matchRoute(routes: Route[], task: string): Route {
  const found = routes.filter((r) => r.task === task);
  if (found.length === 1) return found[0]!;
  throw new Failure('route', {
    detail: found.length ? `routes ${found.map((r) => r.name).join(', ')} all match task ${task}` : `no route matches task ${task}`,
  });
}

// What a tool route's args read of a request's refs: how many from the first, and whether each one's part is read. The
// rest would be ignored, so a request may not carry it.
export function refsRead(route: Route): { count: number; part: (index: number) => boolean } {
  const paths = Object.values(route.args).map((p) => p.split('.')).filter(([a, b]) => a === 'context' && (b === undefined || b === 'refs'));
  const whole = paths.some((p) => p.length < 3);
  return {
    count: whole ? Infinity : Math.max(0, ...paths.map((p) => Number(p[2]) + 1)),
    part: (index) => whole || paths.some((p) => Number(p[2]) === index && (p.length === 3 || p[3] === 'part')),
  };
}

// Each argument is the value at its dotted path into the request's spec. A path that leads nowhere is left out.
export function argsFor(route: Route, spec: object): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [arg, path] of Object.entries(route.args)) {
    let value: unknown = spec;
    for (const key of path.split('.')) value = value && typeof value === 'object' && Object.hasOwn(value, key) ? (value as Record<string, unknown>)[key] : undefined;
    if (value !== undefined) out[arg] = value;
  }
  return out;
}
