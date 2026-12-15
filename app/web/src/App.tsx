import { useEffect, useState } from "react";
import type { Recorder } from "./lib/recorder";
import { DialogHost } from "./ui/Dialog";
import { MenuHost } from "./ui/Menu";
import { Home } from "./pages/Home";
import { Talk } from "./pages/Talk";

const idInAddress = () => location.hash.match(/^#\/talk\/([\w-]+)$/)?.[1] ?? null;

export default function App() {
  const [id, setId] = useState(idInAddress);
  const [recorder, setRecorder] = useState<Recorder | null>(null);

  useEffect(() => {
    const onHash = () => setId(idInAddress());
    addEventListener("hashchange", onHash);
    return () => removeEventListener("hashchange", onHash);
  }, []);

  // For a moment after a talk opens, the list stays under it and fades out.
  const [ghost, setGhost] = useState<string | null>(null);
  const [back, setBack] = useState<string | null>(null);
  useEffect(() => {
    if (!ghost) return;
    const t = setTimeout(() => setGhost(null), 450);
    return () => clearTimeout(t);
  }, [ghost]);
  const open = (talkId: string, fade = true) => {
    if (fade) setGhost(talkId);
    location.hash = `#/talk/${talkId}`;
    setId(talkId);
  };
  return (
    <>
      {(!id || ghost === id || back === id) && (
        <Home
          ghost={id && ghost === id ? ghost : null}
          back={id && back === id ? back : null}
          onOpen={open}
          onRecording={(r) => {
            setRecorder(r);
            open(r.talk.id, false);
          }}
        />
      )}
      {id && <Talk key={id} id={id} recorder={recorder?.talk.id === id ? recorder : null} onRecorded={() => setRecorder(null)} onLeaving={() => setBack(id)} onBack={() => (setBack(null), setId(null), (location.hash = ""))} />}
      <MenuHost />
      <DialogHost />
    </>
  );
}
