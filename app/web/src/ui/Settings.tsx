import { useEffect, useState } from "react";
import { api } from "../api";
import { lang, T } from "../lib/text";
import type { Settings as Choices } from "../types";
import { Popover } from "./Popover";

/** A few choices side by side; one of them is always on. */
function Pick<V extends string | boolean>({ label, options, value, onPick }: { label: string; options: [V, string][]; value: V; onPick: (v: V) => void }) {
  return (
    <div className="setting" role="radiogroup" aria-label={label}>
      <span>{label}</span>
      <div>
        {options.map(([v, name]) => (
          <button key={String(v)} role="radio" aria-checked={v === value} className={`chip ${v === value ? "on" : ""}`} onClick={() => onPick(v)}>
            {name}
          </button>
        ))}
      </div>
    </div>
  );
}

function Panel() {
  const [s, setS] = useState<Choices | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => void api.settings().then(setS).catch(() => setFailed(true)), []);
  const set = <K extends keyof Choices>(key: K, v: Choices[K]) => {
    if (!s || s[key] === v) return;
    const before = s;
    setS({ ...s, [key]: v });
    api.saveSettings({ [key]: v }).then((x) => (setS(x), setFailed(false))).catch(() => (setS(before), setFailed(true)));
  };
  return (
    <>
      <h2>{T.settings}</h2>
      <p className={failed ? "bad" : ""} role={failed ? "alert" : undefined}>{failed ? T.settingsFailed : T.settingsText}</p>
      {/* The rows are there before the values are, so that the panel opens at its full size. */}
      <div className="settings" inert={!s}>
        <Pick label={T.noteLang} value={s?.noteLang ?? "talk"} onPick={(v) => set("noteLang", v)} options={[["talk", T.asTalk], ["zh", "中文"], ["en", "English"]]} />
        <Pick label={T.detail} value={s?.detail ?? "normal"} onPick={(v) => set("detail", v)} options={[["short", T.detailShort], ["normal", T.detailNormal], ["full", T.detailFull]]} />
        <Pick label={T.people} value={s?.people ?? "some"} onPick={(v) => set("people", v)} options={[["some", T.peopleSome], ["none", T.peopleNone]]} />
        <Pick label={T.autoFinal} value={s?.autoFinal ?? true} onPick={(v) => set("autoFinal", v)} options={[[true, T.auto], [false, T.manual]]} />
        <Pick
          label={T.uiLang}
          value={lang}
          onPick={(v) => {
            if (v === lang) return;
            localStorage.setItem("lang", v);
            const u = new URL(location.href);
            u.searchParams.delete("lang");
            history.replaceState(null, "", u);
            location.reload();
          }}
          options={[["zh", "中文"], ["en", "English"]]}
        />
      </div>
    </>
  );
}

export const Settings = ({ cls = "" }: { cls?: string }) => (
  <Popover icon="sliders-horizontal" label={T.settings} cls={`pop ${cls}`}>
    {() => <Panel />}
  </Popover>
);
