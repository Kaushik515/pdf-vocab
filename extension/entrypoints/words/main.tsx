import React from "react";
import ReactDOM from "react-dom/client";
import { WordsApp } from "./WordsApp";
import "@/lib/theme.css";
import "./words.css";

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <WordsApp />
  </React.StrictMode>
);
