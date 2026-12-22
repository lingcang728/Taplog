import { NoteWriter } from "./agents/note-writer.js";
import { broadcast, noteBroadcast } from "./hub.js";
import { appendSentence, readNote, readTranscript } from "./store.js";
import type { TranscriptSentence } from "./types.js";

/**
 * The one way from words to a growing note. A recording hands over sentences as they are spoken, an
 * import as they are transcribed; from here on there is no difference.
 */
export class TalkNotes {
  readonly sentences: TranscriptSentence[];
  private writer: NoteWriter;

  constructor(private talkId: string) {
    this.sentences = readTranscript(talkId);
    this.writer = new NoteWriter(talkId, readNote(talkId, "live"), noteBroadcast(talkId));
  }

  hear(said: Omit<TranscriptSentence, "id">): void {
    const sentence = { ...said, id: this.sentences.length + 1 };
    this.sentences.push(sentence);
    appendSentence(this.talkId, sentence);
    broadcast(this.talkId, { type: "sentence", sentence });
    this.writer.feed(this.sentences);
  }

  /** Nothing more to hear. Resolves when the block being written is finished. */
  close = () => this.writer.close();
}
