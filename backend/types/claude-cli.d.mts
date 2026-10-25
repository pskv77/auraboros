// Matches the ClaudeStatus interface in the pinned adapter source.
export interface ClaudeStatus {
  available: boolean;
  loggedIn: boolean;
  subscription: boolean;
  authMethod?: string;
  plan?: string;
  detail?: string;
  command?: string;
}

export declare function getClaudeStatus(
  env?: Record<string, string | undefined>,
  signal?: AbortSignal,
): Promise<ClaudeStatus>;
