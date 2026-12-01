import React from "react";
import { AppErrorBoundary } from "./AppErrorBoundary";
import { defaultLowPerformanceMode } from "./startupSafety";
import ReactDOM from "react-dom/client";
import { QueryClientProvider } from "@tanstack/react-query";
import { App } from "./App";
import { queryClient } from "./data/queryClient";
import "./styles.css";

// Apply before the first paint; portals inherit the same rendering preference.
if (defaultLowPerformanceMode()) document.documentElement.dataset.prismReducedEffects = "true";

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <AppErrorBoundary>
      <QueryClientProvider client={queryClient}>
        <App />
      </QueryClientProvider>
    </AppErrorBoundary>
  </React.StrictMode>,
);
