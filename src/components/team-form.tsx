"use client";
import { useState } from "react";
import { Emblem } from "./ui";

export const EMBLEMS = ["⚽", "🦁", "🐺", "🦅", "🐉", "🔥", "⚡", "👑", "🛡️", "🚀", "🐂", "🦈", "🌪️", "💎", "🎯", "🍀"];
export const COLORS = ["#3ddc84", "#6cb4ff", "#f5c542", "#ff6b6b", "#c084fc", "#fb923c", "#2dd4bf", "#f472b6"];

export type TeamValue = { name: string; emblem: string; color: string };

export function TeamFields({ value, onChange }: { value: TeamValue; onChange: (v: TeamValue) => void }) {
  return (
    <div className="flex flex-col gap-4">
      <label className="flex flex-col gap-1.5">
        <span className="text-sm text-mute">Название команды</span>
        <input
          required
          minLength={2}
          maxLength={30}
          value={value.name}
          onChange={(e) => onChange({ ...value, name: e.target.value })}
          className="rounded-xl bg-surface-2 px-3 py-2.5 ring-1 ring-line focus:outline-none focus:ring-pitch"
          placeholder="Например, «Красная машина»"
        />
      </label>
      <div>
        <span className="text-sm text-mute">Эмблема</span>
        <div className="mt-1.5 grid grid-cols-8 gap-1.5">
          {EMBLEMS.map((e) => (
            <button
              type="button"
              key={e}
              onClick={() => onChange({ ...value, emblem: e })}
              className={`aspect-square rounded-lg text-xl ${value.emblem === e ? "bg-surface-2 ring-2 ring-pitch" : "bg-surface-2/50"}`}
              aria-label={`Эмблема ${e}`}
            >
              {e}
            </button>
          ))}
        </div>
      </div>
      <div>
        <span className="text-sm text-mute">Цвет</span>
        <div className="mt-1.5 flex gap-2">
          {COLORS.map((c) => (
            <button
              type="button"
              key={c}
              onClick={() => onChange({ ...value, color: c })}
              className={`h-8 w-8 rounded-full ${value.color === c ? "ring-2 ring-ink ring-offset-2 ring-offset-surface" : ""}`}
              style={{ background: c }}
              aria-label={`Цвет ${c}`}
            />
          ))}
        </div>
      </div>
      <div className="flex items-center gap-3 rounded-xl bg-surface-2 p-3">
        <Emblem emblem={value.emblem} color={value.color} size={40} />
        <span className="font-medium">{value.name || "Ваша команда"}</span>
      </div>
    </div>
  );
}

export function useTeamValue(initial?: Partial<TeamValue>) {
  return useState<TeamValue>({ name: "", emblem: EMBLEMS[0], color: COLORS[0], ...initial });
}
