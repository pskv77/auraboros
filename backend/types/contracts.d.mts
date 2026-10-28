import type { Api, Model } from '@earendil-works/pi-ai';
import type { AgentSession, ModelRuntime } from '@earendil-works/pi-coding-agent';

export type Kind = 'test' | 'plan' | 'lesson' | 'factcheck';
export interface Source {
  id: string;
  url: string;
  title: string;
  retrievedAt: string;
  contentHash: string;
  excerpts: string[];
}
export interface Claim {
  id: string;
  text: string;
  target: 'explanation' | 'quiz' | 'plan';
  verdict: 'confirmed' | 'refuted' | 'disputed' | 'insufficient';
  explanation: string;
  citations: { source: string; quote: string }[];
}
export interface FactCheckResult {
  checkedAt: string;
  status: 'unchecked' | 'complete' | 'partial' | 'error';
  sources: Source[];
  claims: Claim[];
  limitation: string;
}
export interface ResearchInput {
  question: string;
  claims: string[];
}
export interface SearchMaterials {
  urls: string[];
  searched: boolean;
}
export interface ResearchOptions {
  search: (input: ResearchInput, signal: AbortSignal) => Promise<SearchMaterials>;
  signal?: AbortSignal;
  onStage?: (stage: string) => void;
  budgetMs?: number;
  readPage?: (
    url: string,
    signal: AbortSignal,
  ) => Promise<{ url: string; title: string; text: string }>;
}
export interface Quiz {
  question: string;
  options: string[];
  correct: number;
  explanation: string;
  factCheck?: FactCheckResult;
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
  factCheck?: FactCheckResult;
  knowledgeDelta?: KnowledgeDelta;
  knowledgeError?: string;
  courseDelta?: CourseDelta;
  courseError?: string;
}
export interface Diagram {
  code: string;
  caption: string;
}
export interface Image {
  prompt: string;
  caption: string;
}
export interface Questionnaire {
  title: string;
  questions: {
    text: string;
    type: 'choice' | 'text';
    options: string[];
  }[];
}
export interface LessonResult extends LearningFields {
  title: string;
  text: string;
  complete: boolean;
  quiz?: Quiz;
  diagram?: Diagram;
  image?: Image;
  questionnaire?: Questionnaire;
}
export interface PlanResult extends LearningFields {
  title: string;
  summary: string;
  lessons: { title: string; goal: string }[];
}
export type TurnResult = { text: string; factCheck?: FactCheckResult } | LessonResult | PlanResult;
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
  research?: import('../research.mjs').Research;
  bridge?: any; 
  allowFormatRetry?: boolean;
  thinkingLevel?: import('@earendil-works/pi-ai').ModelThinkingLevel;
}
export interface Job {
  id: string;
  session: AgentSession | null;
  cancelled: boolean;
  controller: AbortController;
  research: import('../research.mjs').Research | null;
}
export interface Pending {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
}
export type Command =
  | { type: 'host_reply' | 'auth_reply'; id: string; value: unknown; error?: string }
  | { type: 'cancel' }
  | { type: 'status'; id: string; forceCatalog?: boolean }
  | { type: 'login' | 'logout'; id: string; provider: string }
  | {
      type: 'web_test';
      id: string;
      provider: string;
      model: string;
      pricingConfirmation?: string | null;
    }
  | {
      type: 'generate';
      id: string;
      provider: string;
      model: string;
      pricingConfirmation?: string | null;
      kind: Kind;
      prompt: string;
      system: string;
    };
