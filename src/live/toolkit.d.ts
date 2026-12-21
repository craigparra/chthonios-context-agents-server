// The toolkit is JavaScript. These declare the parts of it that the agent server imports.
declare module '@chthonios/context-agents/src/checks/snapshot.js' {
  export function readSnapshot(reader: unknown, namespace: string): Promise<any>;
}
declare module '@chthonios/context-agents/src/checks/write.js' {
  export type Written =
    | { text: string; statements: { name: string; revision: string }[]; sourceDigest: string; source: object; context: string }
    | { unchecked: string };
  export function writeClaim(snapshot: any, member: string, id: string): Written;
  export function writeUnit(snapshot: any, member: string, id: string): Written;
}
declare module '@chthonios/context-agents/src/checks/statement.js' {
  export function writeStatement(statement: unknown): { text: string; statements: { name: string; revision: string }[] };
}
