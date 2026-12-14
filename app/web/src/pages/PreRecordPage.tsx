import React, { useEffect, useRef, useState } from "react";
import { ArrowLeft, Mic, MonitorSpeaker, Volume2 } from "lucide-react";
import { GlassButton, GlassTabs } from "@/components/liquid-glass";
import { Checkbox } from "@/components/liquid-glass/controls/Checkbox";
import { Switch } from "@/components/liquid-glass/controls/Switch";
import { GlassInput } from "@/components/liquid-glass/glass-input";
import { GlassSelect } from "@/components/liquid-glass/glass-select";
import { createLiveTalk } from "../api";

export interface LiveSessionConfig {
  talkId: string;
  title: string;
  audioStream: MediaStream;
  videoStream: MediaStream | null;
  sourceType: "mic" | "system";
}

interface PreRecordPageProps {
  onCancel: () => void;
  onStartLive: (session: LiveSessionConfig) => void;
}

interface AudioDeviceOption {
  value: string;
  label: string;
}

export const PreRecordPage: React.FC<PreRecordPageProps> = ({ onCancel, onStartLive }) => {
  const [title, setTitle] = useState("");
  const [sourceType, setSourceType] = useState<"mic" | "system">("mic");
  const [micDevices, setMicDevices] = useState<AudioDeviceOption[]>([
    { value: "default", label: "System Default Microphone" },
  ]);
  const [selectedMicId, setSelectedMicId] = useState<string>("default");
  const [captureScreen, setCaptureScreen] = useState(true);
  const [consented, setConsented] = useState(false);
  const [levelPct, setLevelPct] = useState(0);
  const [peakSeen, setPeakSeen] = useState(false);
  const [testingAudio, setTestingAudio] = useState(false);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState("");

  const audioStreamRef = useRef<MediaStream | null>(null);
  const videoStreamRef = useRef<MediaStream | null>(null);
  const ctxRef = useRef<AudioContext | null>(null);
  const rafRef = useRef<number>(0);
  const handedOffRef = useRef(false);

  async function refreshDevices() {
    try {
      if (!navigator.mediaDevices?.enumerateDevices) return;
      const list = await navigator.mediaDevices.enumerateDevices();
      const inputs = list.filter((d) => d.kind === "audioinput");
      if (inputs.length === 0) return;
      const opts: AudioDeviceOption[] = inputs.map((d, idx) => ({
        value: d.deviceId || `mic-${idx}`,
        label: d.label || (idx === 0 ? "System Default Microphone" : `Microphone ${idx + 1}`),
      }));
      setMicDevices(opts);
      if (!opts.some((o) => o.value === selectedMicId)) {
        setSelectedMicId(opts[0].value);
      }
    } catch {}
  }

  function stopPreviewStreams() {
    cancelAnimationFrame(rafRef.current);
    ctxRef.current?.close().catch(() => {});
    ctxRef.current = null;
    audioStreamRef.current?.getTracks().forEach((t) => t.stop());
    videoStreamRef.current?.getTracks().forEach((t) => t.stop());
    audioStreamRef.current = null;
    videoStreamRef.current = null;
    setTestingAudio(false);
    setLevelPct(0);
  }

  useEffect(() => {
    refreshDevices();
    return () => {
      if (!handedOffRef.current) stopPreviewStreams();
    };
  }, []);

  async function testAudioAndScreen() {
    setError("");
    stopPreviewStreams();
    setPeakSeen(false);
    try {
      let aStream: MediaStream | null = null;
      let vStream: MediaStream | null = null;

      if (sourceType === "mic") {
        const audioConstraint =
          selectedMicId && selectedMicId !== "default"
            ? { deviceId: { exact: selectedMicId } }
            : true;
        aStream = await navigator.mediaDevices.getUserMedia({ audio: audioConstraint, video: false });
        if (captureScreen) {
          vStream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });
        }
        await refreshDevices();
      } else {
        const display = await navigator.mediaDevices.getDisplayMedia({
          video: true,
          audio: true,
          // @ts-expect-error Chrome macOS systemAudio option
          systemAudio: "include",
        });
        if (display.getAudioTracks().length === 0) {
          display.getTracks().forEach((t) => t.stop());
          throw new Error(
            'No audio track received. Enable "Also share tab/system audio" in the browser picker, or switch to Microphone.'
          );
        }
        aStream = new MediaStream(display.getAudioTracks());
        vStream = captureScreen ? new MediaStream(display.getVideoTracks()) : null;
      }

      audioStreamRef.current = aStream;
      videoStreamRef.current = vStream;
      setTestingAudio(true);

      const ctx = new AudioContext();
      ctxRef.current = ctx;
      const src = ctx.createMediaStreamSource(aStream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 512;
      src.connect(analyser);
      const buf = new Uint8Array(analyser.fftSize);
      const tick = () => {
        analyser.getByteTimeDomainData(buf);
        let maxDev = 0;
        for (let i = 0; i < buf.length; i++) {
          const d = Math.abs(buf[i] - 128) / 128;
          if (d > maxDev) maxDev = d;
        }
        const pct = Math.min(100, Math.round(maxDev * 280));
        setLevelPct(pct);
        if (pct >= 4) setPeakSeen(true);
        rafRef.current = requestAnimationFrame(tick);
      };
      tick();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Failed to access audio or screen");
      stopPreviewStreams();
    }
  }

  async function handleStart() {
    if (!audioStreamRef.current || !consented) return;
    setStarting(true);
    setError("");
    try {
      const talk = await createLiveTalk({
        title:
          title.trim() ||
          `Live Talk ${new Date().toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit" })}`,
        sourceType,
        hasVideo: Boolean(videoStreamRef.current),
      });
      cancelAnimationFrame(rafRef.current);
      ctxRef.current?.close().catch(() => {});
      ctxRef.current = null;
      handedOffRef.current = true;
      onStartLive({
        talkId: talk.id,
        title: talk.title,
        audioStream: audioStreamRef.current,
        videoStream: videoStreamRef.current,
        sourceType,
      });
    } catch (err: unknown) {
      handedOffRef.current = false;
      setError(err instanceof Error ? err.message : "Could not create live session");
      setStarting(false);
    }
  }

  return (
    <div className="relative min-h-dvh">
      <div
        aria-hidden
        className="app-backdrop-grid pointer-events-none fixed inset-x-0 top-0 -z-10 h-96"
      />

      <header className="sticky top-0 z-20 px-6 py-3">
        <div className="mx-auto grid max-w-[920px] grid-cols-[1fr_auto_1fr] items-center gap-4">
          <div className="flex justify-start">
            <GlassButton
              size="md"
              material="clear"
              icon={<ArrowLeft />}
              iconPosition="start"
              onClick={() => {
                stopPreviewStreams();
                onCancel();
              }}
            >
              Talks
            </GlassButton>
          </div>
          <span className="text-[15px] font-semibold tracking-tight text-[var(--ink)]">
            New Recording
          </span>
          <div />
        </div>
      </header>

      <main className="mx-auto max-w-[560px] px-6 py-10">
        <div className="flex flex-col gap-6 rounded-[28px] border border-[var(--line)] bg-[var(--paper)] p-7">
          <div className="flex flex-col gap-2">
            <label htmlFor="talk-title" className="text-[13px] font-medium text-[var(--ink2)]">
              Talk title
            </label>
            <GlassInput
              id="talk-title"
              size="lg"
              aria-label="Talk title"
              value={title}
              onValueChange={setTitle}
              placeholder="Untitled talk"
              className="w-full"
            />
          </div>

          <div className="flex flex-col gap-2">
            <span className="text-[13px] font-medium text-[var(--ink2)]">Audio source</span>
            <GlassTabs
              aria-label="Audio source"
              size="lg"
              value={sourceType}
              onValueChange={(v) => {
                stopPreviewStreams();
                setSourceType(v);
              }}
              className="w-full *:flex-1"
              options={[
                { value: "mic", label: "Microphone", icon: <Mic /> },
                { value: "system", label: "System / Tab", icon: <MonitorSpeaker /> },
              ]}
            />
          </div>

          {sourceType === "mic" && (
            <GlassSelect
              label="Input device"
              className="w-full"
              value={selectedMicId}
              onValueChange={(v) => {
                if (v) {
                  stopPreviewStreams();
                  setSelectedMicId(v);
                }
              }}
              options={micDevices}
            />
          )}

          <div className="flex items-center justify-between gap-4 py-1">
            <div className="min-w-0">
              <div className="text-[14px] font-medium text-[var(--ink)]">Capture screen</div>
              <div className="text-[12px] text-[var(--muted)]">
                Stored locally for replay only
              </div>
            </div>
            <Switch
              checked={captureScreen}
              onChange={(next) => {
                if (testingAudio) stopPreviewStreams();
                setCaptureScreen(next);
              }}
              label=""
              size="md"
              color="#17808E"
            />
          </div>

          <div className="flex flex-col gap-2">
            <span className="text-[13px] font-medium text-[var(--ink2)]">Audio level</span>
            <div className="flex items-center gap-3">
              <GlassButton
                size="lg"
                material="clear"
                icon={<Volume2 />}
                iconPosition="start"
                onClick={testAudioAndScreen}
              >
                {testingAudio ? "Re-check" : "Check Audio"}
              </GlassButton>
              <div className="h-2.5 flex-1 overflow-hidden rounded-full border border-[var(--line)] bg-[var(--soft)]">
                <div
                  className="h-full rounded-full bg-[var(--theme)] transition-[width] duration-75"
                  style={{ width: `${levelPct}%` }}
                />
              </div>
              <span className="w-20 text-right text-[12.5px] font-medium text-[var(--muted)] tabular-nums">
                {testingAudio ? (peakSeen ? `${levelPct}%` : "Listening…") : "Unchecked"}
              </span>
            </div>
          </div>

          <div className="pt-1">
            <Checkbox
              size="sm"
              color="#17808E"
              checked={consented}
              onChange={setConsented}
              label="Speaker consented to recording and transcription"
              description="Audio and text are sent to ASR and LLM services"
            />
          </div>

          {error && (
            <div className="rounded-2xl border border-[var(--caveat)] bg-[var(--caveat-soft)] px-4 py-2.5 text-[13px] text-[var(--caveat)]">
              {error}
            </div>
          )}

          <div className="flex items-center justify-end gap-3 pt-2">
            <GlassButton
              size="lg"
              material="clear"
              onClick={() => {
                stopPreviewStreams();
                onCancel();
              }}
            >
              Cancel
            </GlassButton>
            <GlassButton
              size="lg"
              material="tinted"
              className="bg-[#17808E] text-white"
              disabled={!testingAudio || !consented || starting}
              onClick={handleStart}
            >
              {starting ? "Starting…" : "Start Recording"}
            </GlassButton>
          </div>
        </div>
      </main>
    </div>
  );
};
