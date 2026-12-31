export type SourceKind = "main" | "again" | "caveat" | "example";

export type AsrProvider = "qianwen" | "aliyun";

export type AuthMode = "local" | "none" | "custom" | "demo";

export interface AuthStatus {
  cloudMode: boolean;
  mode: AuthMode;
  canUseAi: boolean;
  asrProvider: AsrProvider;
  hasAsrKey: boolean;
  hasDeepseekKey: boolean;
  deepseekProvider: "official" | "opencode";
  usingFallbackModel: boolean;
  activeLlmModel: string;
  fallbackModel: string;
  fallbackWarning: boolean;
  turnstileSiteKey: string;
  turnstileRequired: boolean;
  demoAvailable: boolean;
  customKeyMasked?: {
    asr?: string;
    deepseek?: string;
  };
}

export interface TalkMeta {
  id: string;
  title: string;
  speaker?: string;
  createdAt: string;
  durationMs: number;
  language: string;
  sourceType: "mic" | "system" | "import";
  mediaFile: string;
  hasVideo: boolean;
  status: "recording" | "transcribing" | "generating" | "ready" | "error";
  errorMessage?: string;
  hasLiveNote: boolean;
  hasFinalNote: boolean;
  hasFrozenNote: boolean;
  /** The note "write again" replaced last can be brought back. */
  hasPreviousNote?: boolean;
  titleByUser?: boolean;
  /** Preloaded read-only sample talk in cloud mode. */
  isSample?: boolean;
  readonly?: boolean;
  tags?: string[];
  progress?: { step: "asr" | "plan" | "sections"; done?: number; total?: number };
  /** When the list picture was last saved; only in the talk list. */
  thumbAt?: number;
}

/** What the server is doing for a talk right now; only what has really begun. */
export interface Work {
  /** Cutting a piece out of the file, or waiting for its transcription. */
  hear?: "cut" | "listen";
  /** The words were sent and no answer is here yet, the answer is coming in, or it failed and is tried again. */
  agent?: "asked" | "writing" | "checking" | "retry";
  planning?: boolean;
}

/** What the listener chose about their notes. Kept by the server, because the prompts use it. */
export interface Settings {
  noteLang: "talk" | "zh" | "en";
  detail: "short" | "normal" | "full";
  autoFinal: boolean;
}

export interface TranscriptSentence {
  id: number;
  startMs: number;
  endMs: number;
  text: string;
}

export interface NoteSource {
  sentences: [number, number];
  kind: SourceKind;
  startMs?: number;
  endMs?: number;
}

export interface NoteSection {
  id: string;
  title: string;
  sectionCss?: string;
}

/** One line of the text version, with the sentences it comes from. */
export type PlainItem = string | { text: string; s?: [number, number] };

export interface NoteBlock {
  id: string;
  /** Still from the note that is being replaced. */
  old?: boolean;
  section: string;
  title: string;
  /** The idea in a few words, for labels on the talk bar. Older notes may not have it. */
  topic?: string;
  /** Legacy free-form HTML block (older live/final notes). */
  html?: string;
  /** Intelligent UI source: Markdown + JS blocks + JSX primitives. Preferred when present. */
  ui?: string;
  plain: PlainItem[];
  sources: NoteSource[];
  rev: number;
  updatedReason?: string;
  fallbackTextOnly?: boolean;
}

/** A block that is being written. Everything but its words is known from the start. */
export interface NoteDraft {
  id: string;
  sectionId: string;
  sectionTitle: string;
  title: string;
  topic?: string;
  sources: NoteSource[];
  /** How much of the text was there before, when the pen goes on with an existing block. */
  before: number;
}

export interface TalkPalette {
  theme: string;
  themeSoft: string;
  c1: string;
  c1Soft: string;
  c2: string;
  c2Soft: string;
  c3: string;
  c3Soft: string;
}

export interface NoteDocument {
  version: "live" | "final" | "frozen" | "draft";
  model?: string;
  generatedAt: string;
  title?: string;
  lead?: string;
  colorCues?: string;
  palette?: TalkPalette;
  sections: NoteSection[];
  blocks: NoteBlock[];
}

export interface ResolvedCitation {
  sentenceId: number;
  startMs: number;
  endMs: number;
  text: string;
}

export interface LiveQuestion {
  id: string;
  askedAtMs: number;
  createdAt: string;
  question: string;
  answer: string;
  thinkingSummary?: string;
  citations: ResolvedCitation[];
  model: string;
  blocks?: string[];
  images?: number;
}

export interface TalkDetailResponse {
  talk: TalkMeta;
  sentences: TranscriptSentence[];
  liveNote: NoteDocument | null;
  finalNote: NoteDocument | null;
  frozenNote: NoteDocument | null;
  /** While an import is being written up: section titles, and the sections that are done. */
  draftNote?: NoteDocument | null;
  questions: LiveQuestion[];
}
