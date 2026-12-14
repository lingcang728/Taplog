import React, { useEffect, useState } from "react";
import { GlassToaster } from "@/components/liquid-glass/glass-toast";
import { useTheme } from "./lib/theme";
import { HomePage } from "./pages/HomePage";
import { NotePage } from "./pages/NotePage";
import { PreRecordPage, type LiveSessionConfig } from "./pages/PreRecordPage";
import { RecordPage } from "./pages/RecordPage";

type Route =
  | { view: "home" }
  | { view: "pre-record" }
  | { view: "recording"; session: LiveSessionConfig }
  | { view: "note"; talkId: string };

function initialRoute(): Route {
  const hash = window.location.hash;
  const m = hash.match(/^#\/note\/([a-zA-Z0-9_-]+)$/);
  if (m) return { view: "note", talkId: m[1] };
  if (hash === "#/record/setup") return { view: "pre-record" };
  return { view: "home" };
}

export default function App() {
  const [route, setRoute] = useState<Route>(initialRoute);
  const { preference, setPreference } = useTheme();

  useEffect(() => {
    if (route.view === "home") {
      if (window.location.hash) history.replaceState(null, "", window.location.pathname + window.location.search);
    } else if (route.view === "pre-record") {
      window.location.hash = "#/record/setup";
    } else if (route.view === "note") {
      window.location.hash = `#/note/${route.talkId}`;
    }
  }, [route]);

  useEffect(() => {
    const onHash = () => {
      setRoute((prev) => {
        if (prev.view === "recording") return prev;
        return initialRoute();
      });
    };
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  return (
    <>
      {route.view === "pre-record" ? (
        <PreRecordPage
          onCancel={() => setRoute({ view: "home" })}
          onStartLive={(session) => setRoute({ view: "recording", session })}
        />
      ) : route.view === "recording" ? (
        <RecordPage
          session={route.session}
          onFinished={(talkId) => setRoute({ view: "note", talkId })}
        />
      ) : route.view === "note" ? (
        <NotePage
          talkId={route.talkId}
          onBack={() => setRoute({ view: "home" })}
          themePreference={preference}
          onThemeChange={setPreference}
        />
      ) : (
        <HomePage
          onOpenTalk={(talkId) => setRoute({ view: "note", talkId })}
          onStartRecord={() => setRoute({ view: "pre-record" })}
          themePreference={preference}
          onThemeChange={setPreference}
        />
      )}

      <GlassToaster side="bottom" align="end" aria-label="Notifications" />
    </>
  );
}
