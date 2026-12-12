"use client";

import { useState, type ReactNode } from "react";

export function StageFilter({ rows, all, label }: {
  rows: { id: string; stage: string; content: ReactNode }[];
  all: string;
  label: string;
}) {
  const [selected, select] = useState("");
  const stages = [...new Set(rows.map(row => row.stage))];
  const active = stages.includes(selected) ? selected : "";
  return (
    <>
      {stages.length > 1 && (
        <div className="bout-filters" role="group" aria-label={label}>
          {["", ...stages].map(stage => (
            <button type="button" key={stage} aria-pressed={active === stage} onClick={() => select(stage)}>
              {stage || all}
            </button>
          ))}
        </div>
      )}
      <div className="bout-list">
        {rows.map(row => (
          <section key={row.id} hidden={!!active && active !== row.stage}>{row.content}</section>
        ))}
      </div>
    </>
  );
}
