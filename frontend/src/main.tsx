import React from "react";
import ReactDOM from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import App from "./App";
import "./design/tokens.css";
import "./design/material.css";
import "./design/studio.css";
import { installMaterialEffects } from "./design/liquid";

installMaterialEffects();

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <BrowserRouter>
      <App />
    </BrowserRouter>
  </React.StrictMode>,
);
