// The toolkit is JavaScript. These declare the parts of it that measure/ and the tests import.
declare module '@chthonios/context-agents/src/checks/snapshot.js' {
  export type Ref = { apiVersion: string; namespace: string; kind: string; name: string };
  export type Unit = {
    id: string; kind: string; range: [number, number]; lines: [number, number]; parent?: string | null; state: string;
    claims?: string[] | null; citedBy?: string[] | null;
  };
  export type Member = { ref: Ref; file: string; source: string; sha256: string; ledger: { format: string; source: { sha256: string }; units: Unit[] } };
  type Term = { apiVersion?: string; namespace?: string; kind?: string; name?: string; value?: unknown };
  export type Stmt = { name: string; claim: string; member: string; revision: string; subject: Term; predicate: Term; object: Term };
  export type Snapshot = {
    namespace: string; members: Member[]; statements: Stmt[];
    resources: Map<string, { kind: string; labels: string[]; alt: string[] }>; predicates: Map<string, string>;
  };
  export function readSnapshot(reader: unknown, namespace: string): Promise<Snapshot>;
}
declare module '@chthonios/context-agents/src/checks/write.js' {
  export type Written =
    | { text: string; statements: { name: string; revision: string }[]; sourceDigest: string; source: object; context: string }
    | { unchecked: string };
  export function writeClaim(snapshot: import('@chthonios/context-agents/src/checks/snapshot.js').Snapshot, member: string, id: string): Written;
  export function writeUnit(snapshot: import('@chthonios/context-agents/src/checks/snapshot.js').Snapshot, member: string, id: string): Written;
  export function passagesOf(text: string): string;
}
declare module '@chthonios/context-agents/src/checks/statement.js' {
  export function writeStatement(statement: unknown): { text: string; statements: { name: string; revision: string }[] };
}
declare module '@chthonios/context-agents/src/checks/verdict.js' {
  export function recordVerdict(input: { request: object; prepared: object; judgement: object; versions?: object }, now?: Date):
    { resource: object } | { refused: string };
}
