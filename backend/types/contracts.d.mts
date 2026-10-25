import type { Api, Model } from '@earendil-works/pi-ai';
import type { AgentSession, ModelRuntime } from '@earendil-works/pi-coding-agent';

export type Kind = 'test' | 'plan' | 'lesson';
export interface Quiz {
  question: string;
  options: string[];
  correct: number;
  explanation: string;
}
export interface LessonResult {
  title: string;
  text: string;
  complete: boolean;
  quiz?: Quiz;
}
export interface PlanResult {
  title: string;
  summary: string;
  lessons: { title: string; goal: string }[];
}
export type TurnResult = { text: string } | LessonResult | PlanResult;
export interface TurnOptions {
  runtime: ModelRuntime;
  model: Model<Api>;
  kind: Kind;
  prompt: string;
  system: string;
  cwd: string;
  onDelta?: (text: string) => void;
  onSession?: (session: AgentSession) => void;
  isCancelled?: () => boolean;
}
export interface Job {
  id: string;
  session: AgentSession | null;
  cancelled: boolean;
}
export interface Pending {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
}
export type Command =
  | { type: 'host_reply' | 'auth_reply'; id: string; value: unknown; error?: string }
  | { type: 'cancel' }
  | { type: 'status'; id: string }
  | { type: 'login' | 'logout'; id: string; provider: string }
  | {
      type: 'generate';
      id: string;
      provider: string;
      model: string;
      kind: Kind;
      prompt: string;
      system: string;
    };
