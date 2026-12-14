export type SourceKind = "main" | "again" | "caveat" | "example";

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

export interface NoteBlock {
  id: string;
  section: string;
  title: string;
  html: string;
  plain: string[];
  sources: NoteSource[];
  rev: number;
  updatedReason?: string;
  fallbackTextOnly?: boolean;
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
  version: "live" | "final" | "frozen";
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
}

export interface LogEntry {
  ts: string;
  kind: "asr" | "live_note" | "rewrite" | "qa" | "system";
  model?: string;
  durationMs?: number;
  detail: Record<string, unknown>;
}
