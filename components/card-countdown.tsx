"use client";

import { useEffect, useState } from "react";
import { timeUntilCard } from "@/lib/home-card";

export function CardCountdown({ target, label }: { target: number; label: string }) {
  const [remaining, setRemaining] = useState<string | null>(null);

  useEffect(() => {
    const update = () => {
      const value = timeUntilCard(target, Date.now());
      setRemaining(value);
      if (!value) window.clearInterval(timer);
    };
    const timer = window.setInterval(update, 1000);
    update();
    return () => window.clearInterval(timer);
  }, [target]);

  return remaining ? (
    <div className="card-countdown" role="timer" aria-label={label}>
      <span>{label}</span>
      {remaining}
    </div>
  ) : null;
}
