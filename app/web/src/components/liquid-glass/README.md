# Liquid Glass UI (vendored)

Copied verbatim from https://liquidglass.onemorethink.dev/r/liquid-glass.json (MIT, see LICENSE):
`engine.ts`, `dom-snapshot.ts`, `glass-layer.tsx`, `glass-card.tsx`.

Two patches, marked `PATCH (Group 17)` in `engine.ts`:
1. The fragment shader's `roundRect` is swapped for our continuous-curvature corners and capsules
   (`src/lib/glassCorners.ts`, from the tokens in `tokens.css`); `withAppCorners` throws if `roundRect` changed.
2. In `cohere`, buttons melt only into buttons on the same glass surface (a popover's buttons never melt
   into the page's buttons under the popover).
3. In `glass-layer.tsx`, the hover and press swell (`PRESS_SCALE`, `HOVER_SCALE`) became one exported
   object, `HOST_SCALE`, so `ui/Glass.tsx` can tune it like the engine's exported GLOW, LIGHT and SPRINGS.
After updating these files from upstream, put all three back.
