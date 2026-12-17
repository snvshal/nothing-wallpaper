import React from "react";
import ReactDOM from "react-dom/client";
import "../styles/global.css";
import "./island.css";
import IslandApp from "./IslandApp";
import { ensureLiquidRefractFilter } from "../lib/liquid-filter";

ensureLiquidRefractFilter();

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <IslandApp />
  </React.StrictMode>,
);
