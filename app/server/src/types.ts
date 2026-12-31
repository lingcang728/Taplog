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

export type TalkStatus =
  | "recording"
  | "transcribing"
  | "generating"
  | "ready"
  | "error";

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
  status: TalkStatus;
  errorMessage?: string;
  hasLiveNote: boolean;
  hasFinalNote: boolean;
  hasFrozenNote: boolean;
  /** The note that "write again" replaced last is still there. */
  hasPreviousNote?: boolean;
  /** The user typed the title, so the model must not replace it. */
  titleByUser?: boolean;
  /** Preloaded read-only sample talk (cloud mode). */
  isSample?: boolean;
  /** Cannot be edited, overwritten, or deleted by visitors. */
  readonly?: boolean;
  /** Parts of the sound nobody has transcribed yet; [from, null] means until the end. A new import is one
   * single gap, a recording has them where the network was down. */
  gaps?: [number, number | null][];
  /** Topic tags the final rewrite gives the talk. */
  tags?: string[];
  /** How far the work after recording or import has got, for the talk list and the bar. */
  progress?: { step: "asr" | "plan" | "sections"; done?: number; total?: number };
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

/** One line of the text version. `s` is the sentence range it comes from. */
export type PlainItem = string | { text: string; s?: [number, number] };

export const plainText = (p: PlainItem): string => (typeof p === "string" ? p : p.text);

export interface NoteBlock {
  id: string;
  /** Still from the note that is being replaced. Only in a draft, never saved. */
  old?: boolean;
  section: string;
  title: string;
  /** The idea in a few words, for labels on the talk bar. */
  topic?: string;
  /** Intelligent UI source (Markdown + {{ JS }} + JSX primitives). New blocks only carry this. */
  ui?: string;
  /** Legacy free-form HTML block, kept so older notes still load. */
  html?: string;
  plain: PlainItem[];
  sources: NoteSource[];
  rev: number;
  updatedReason?: string;
  fallbackTextOnly?: boolean;
}

/** A block that is being written right now. Its text follows piece by piece. */
export interface NoteDraft {
  id: string;
  sectionId: string;
  sectionTitle: string;
  title: string;
  topic?: string;
  /** With times. Empty when the model gave no usable sentence numbers: then nothing is connected. */
  sources: NoteSource[];
  /** How much of the text was already on the page (a block that is being continued). */
  before: number;
}

/** What is going on right now for a talk that is being worked on. Only what has really begun. */
export interface Work {
  /** Getting words out of the sound: cutting out a piece, or waiting for the transcription. */
  hear?: "cut" | "listen";
  /** The agent that writes: sent the words and waiting, answering, or trying again after a failure. */
  agent?: "asked" | "writing" | "checking" | "retry";
  /** The agent is laying out the whole note, not writing a block. */
  planning?: boolean;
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
  themeDark?: string;
  themeSoftDark?: string;
}

export interface NoteDocument {
  version: "live" | "final" | "frozen" | "draft";
  model?: string;
  generatedAt: string;
  kicker?: string;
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
  /** Note blocks the listener pointed at when asking. */
  blocks?: string[];
  /** How many pictures came with the question. The pictures themselves are not kept. */
  images?: number;
}

export interface LogEntry {
  ts: string;
  kind: "asr" | "live_note" | "rewrite" | "qa" | "system";
  model?: string;
  durationMs?: number;
  detail: Record<string, unknown>;
}
