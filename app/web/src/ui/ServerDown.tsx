import { T } from "../lib/text";
import { Icon } from "./Icon";

/** Shown in place of the content. It goes away by itself once the server answers. */
export const ServerDown = () => (
  <div className="down" role="alert">
    <span className="art"><Icon n="server-off" /></span>
    <h2>{T.noServer}</h2>
    <code>npm run dev</code>
  </div>
);
