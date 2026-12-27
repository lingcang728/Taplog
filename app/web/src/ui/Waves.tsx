import { AlwaveCanvasRenderer } from "@apple-like-waves/canvas";
import { createSpectrumAnalyzer } from "@apple-like-waves/core";
import { useEffect, useRef } from "react";

/** Live sound bars, drawn by apple-like-waves (github.com/kmgcc/apple-like-waves). */
export function Waves({ source, bands, bar, gap, color, cls }: { source: AnalyserNode; bands: number; bar: number; gap: number; color: string; cls: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const analyzer = createSpectrumAnalyzer({ bandCount: bands, sampleRate: source.context.sampleRate, inputGain: 2 });
    const view = new AlwaveCanvasRenderer(ref.current!, { bandCount: bands, capsuleWidth: bar, capsuleSpacing: gap, color });
    const pcm = new Float32Array(source.fftSize);
    let last = performance.now();
    let frame = requestAnimationFrame(function draw(now) {
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      const on = source.context.state === "running";
      view.setPlaying(on);
      source.getFloatTimeDomainData(pcm);
      analyzer.pushSamples(pcm);
      view.render(on ? analyzer.step(dt) : new Array(bands).fill(0), dt);
      frame = requestAnimationFrame(draw);
    });
    return () => cancelAnimationFrame(frame);
  }, [source, bands, bar, gap, color]);
  return <canvas ref={ref} className={cls} data-glass-clean="" aria-hidden="true" />;
}
