import type { Api, Model } from '@earendil-works/pi-ai';
import type { AgentSession, ModelRuntime } from '@earendil-works/pi-coding-agent';

export type Kind = 'test' | 'plan' | 'lesson';
export interface Quiz {
  question: string;
  options: string[];
  correct: number;
  explanation: string;
}
export interface KnowledgeDelta {
  processedEvents: string[];
  concepts: { id: string; label: string; domain: string; aliases: string[] }[];
  observations: {
    event: string;
    concept: string;
    outcome: 'unverified' | 'introduced' | 'demonstrated' | 'gap';
    reason: string;
    misconception: string;
  }[];
  relations: {
    source: string;
    target: string;
    kind: 'prerequisite' | 'part_of' | 'related';
    event: string;
  }[];
}
export interface CourseDelta {
  reason: string;
  events: string[];
  add: { id: string; title: string; goal: string }[];
  skip: string[];
  order: string[];
}
export interface LearningFields {
  knowledgeDelta?: KnowledgeDelta;
  knowledgeError?: string;
  courseDelta?: CourseDelta;
  courseError?: string;
}
export interface LessonResult extends LearningFields {
  title: string;
  text: string;
  complete: boolean;
  quiz?: Quiz;
}
export interface PlanResult extends LearningFields {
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
