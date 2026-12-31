import { useEffect, useRef, useState } from "react";
import type { Recorder } from "./lib/recorder";
import { CloudAuthHost } from "./ui/CloudAuth";
import { DialogHost } from "./ui/Dialog";
import { EdgeBlurFilters } from "./ui/Fade";
import { MenuHost } from "./ui/Menu";
import { Home } from "./pages/Home";
import { Talk } from "./pages/Talk";

const idInAddress = () => location.hash.match(/^#\/talk\/([\w-]+)$/)?.[1] ?? null;

interface Session {
  id: string;
  key: number;
}

export default function App() {
  const nav = useRef(0);
  const [session, setSession] = useState<Session | null>(() => {
    const initial = idInAddress();
    return initial ? { id: initial, key: 0 } : null;
  });
  const sessionRef = useRef(session);
  sessionRef.current = session;
  const [recorder, setRecorder] = useState<Recorder | null>(null);

  // For a moment after a talk opens, the list stays under it and blurs out.
  // Home stays mounted while a talk is open so returning never reloads it or loses filters.
  // Track ghost/back by monotonic session key so rapid open -> back -> reopen never collides.
  const [ghost, setGhost] = useState<number | null>(null);
  const [back, setBack] = useState<number | null>(null);

  useEffect(() => {
    const onNav = () => {
      const next = idInAddress();
      if (next === (sessionRef.current?.id ?? null)) return;
      const k = ++nav.current;
      setGhost(null);
      setBack(null);
      setSession(next ? { id: next, key: k } : null);
    };
    addEventListener("popstate", onNav);
    addEventListener("hashchange", onNav);
    return () => {
      removeEventListener("popstate", onNav);
      removeEventListener("hashchange", onNav);
    };
  }, []);

  useEffect(() => {
    if (ghost === null) return;
    const t = setTimeout(() => setGhost((cur) => (cur === ghost ? null : cur)), 780);
    return () => clearTimeout(t);
  }, [ghost]);

  const open = (talkId: string, fade = true) => {
    const k = ++nav.current;
    setBack(null);
    setGhost(fade ? k : null);
    setSession({ id: talkId, key: k });
    const targetHash = `#/talk/${talkId}`;
    if (location.hash !== targetHash) history.pushState(null, "", targetHash);
  };

  const leaveStart = (k: number) => {
    if (k !== nav.current) return;
    setGhost(null);
    setBack(k);
  };

  const leaveDone = (k: number) => {
    if (k !== nav.current) return;
    nav.current++;
    setGhost(null);
    setBack(null);
    setSession(null);
    if (location.hash) history.replaceState(null, "", location.pathname + location.search);
  };

  const homeState = !session ? "active" : ghost === session.key ? "ghost" : back === session.key ? "back" : "hidden";
  return (
    <>
      <Home
        state={homeState}
        talkId={session?.id ?? null}
        sessionKey={session?.key ?? 0}
        onOpen={open}
        onRecording={(r) => {
          setRecorder(r);
          open(r.talk.id, false);
        }}
      />
      {session && (
        <Talk
          key={`${session.id}-${session.key}`}
          id={session.id}
          recorder={recorder?.talk.id === session.id ? recorder : null}
          onRecorded={() => setRecorder(null)}
          onLeaving={() => leaveStart(session.key)}
          onBack={() => leaveDone(session.key)}
        />
      )}
      <MenuHost />
      <DialogHost />
      <CloudAuthHost />
      <EdgeBlurFilters />
    </>
  );
}
