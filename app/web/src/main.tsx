import "./liquid-glass.css";
import "./styles.css";
import { createRoot } from "react-dom/client";
import App from "./App";
import { tuneGlass } from "./ui/Glass";

tuneGlass();

createRoot(document.getElementById("root")!).render(<App />);
