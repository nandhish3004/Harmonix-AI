"use client";

import React, { useEffect } from "react";
import { AlertTriangle, RotateCcw, Home } from "lucide-react";
import { HudButton } from "@/components/ui/HudButton";

export default function GlobalRouteError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error("HARMONIX-AR route error:", error);
  }, [error]);

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-[#0D191C] flex flex-col items-center justify-center p-6 text-center space-y-4">
      <div className="w-14 h-14 rounded-2xl bg-red-100 dark:bg-red-950/50 text-red-600 dark:text-[#FF4444] flex items-center justify-center">
        <AlertTriangle className="w-7 h-7" />
      </div>
      <div className="space-y-1 max-w-xs">
        <h2 className="text-lg font-extrabold text-slate-900 dark:text-[#F5FDFF]">
          Inspection Module Interrupted
        </h2>
        <p className="text-xs text-slate-600 dark:text-[#8C999A] leading-relaxed">
          {error.message || "An unexpected error occurred in the AR or physics pipeline."}
        </p>
      </div>
      <div className="flex flex-col gap-2 w-full max-w-xs pt-2">
        <HudButton variant="primary" size="md" fullWidth onClick={reset} className="flex items-center justify-center gap-2">
          <RotateCcw className="w-4 h-4" />
          <span>Retry Screen</span>
        </HudButton>
        <HudButton
          variant="secondary"
          size="md"
          fullWidth
          onClick={() => {
            window.location.href = "/setup";
          }}
          className="flex items-center justify-center gap-2"
        >
          <Home className="w-4 h-4" />
          <span>Restart Inspection</span>
        </HudButton>
      </div>
    </div>
  );
}
