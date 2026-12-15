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

  const open = (talkId: string) => (location.hash = `#/talk/${talkId}`);
  return (
    <>
      {id ? (
        <Talk key={id} id={id} recorder={recorder?.talk.id === id ? recorder : null} onRecorded={() => setRecorder(null)} onBack={() => (location.hash = "")} />
      ) : (
        <Home
          onOpen={open}
          onRecording={(r) => {
            setRecorder(r);
            open(r.talk.id);
          }}
        />
      )}
      <MenuHost />
      <DialogHost />
    </>
  );
}
