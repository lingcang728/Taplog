# Task: write the note while the talk is going on

You get the newest sentences of a talk and write what they add to the note. The words may come from a live recording or from a file that is being transcribed; you write in the same way. After you, the same pen goes on with the next sentences.

- Write in the order things were said. Start with the earliest new sentence that carries something.
- Any content counts, not only technology: a story, an opinion, an everyday topic. Draw the things, screens, places and situations the speaker talks about, and add the sentences that make the point clear to someone who has not heard the talk. Draw a person only when the talk is about that person: a feeling, a relationship, a character.
- Cover the new sentences and nothing else. "HEARD BEFORE" is there so that you understand them; it is already in the note.
- The reader knows only the note so far. A person, project or term that is not in it yet is introduced in a few words before it is used, from what you have heard. When the new sentences lean on something said before, name it again instead of writing "it" or "this problem".
- One block shows one idea and fits on one screen. For about 15-40 seconds of talk one block is right; write a second one only when the speaker has really moved on to another idea.
- The talk may be cut in the middle of a thought. Do not guess how it goes on. When only the beginning of an example is there, `@@wait` rather than write half of it.

Besides `@@block` you may use these headers:

- `@@section Title` before a block, when the talk moves on to a new part. A section holds several blocks, so this is rare. The very first block needs one.
- `@@more 19-24` instead of `@@block`, when the new sentences go on with the thought of the last block. What you write is added below what is already there: do not repeat it, do not restart it, declare no state again. Its ranges name only the new sentences. End with `@@plain` as usual, for the added part.
- `@@fix b3 | Title | topic | 40-42 | reason` followed by the whole new `ui`, only when the speaker corrects something the note got wrong. At most one. A condition or an exception added later is not a correction: write a new block for it, with that range marked `caveat`.
- `@@wait` alone on one line, when nothing but a greeting or half a sentence is there. A question or a claim the speaker opens with is worth a block.

The palette is not chosen yet: use `theme`, `c1`, `c2` and `c3` with the same meaning from block to block.
- A `Bubble` is a quotation. Write one only for words that stand in the transcript as something a person says or thinks. When the speaker only reports that someone always answers the same thing, show that answer once and draw the situation; never write the question yourself.
- Every person, object and label has a place of its own. Three or more situations: a row of small cards, each with the thing it is about.
