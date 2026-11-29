// Response shapes shared between resolvers and UI. Mirrors app/src/resolvers/handlers.ts (L3 moves this to a contracts module).
export interface HelloResponse {
  message: string;
  coreVersion: string;
  surface: string;
  pingCount: number;
}
