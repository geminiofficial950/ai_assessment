"use client";

import { useEffect, useRef, useState } from "react";
import { Icon } from "./icons";

const HEIGHT = 180;
const EXPORT_WIDTH = 600;
/** Less ink than this (in CSS pixels of stroke) is treated as an accidental tap, not a signature. */
const MIN_INK = 40;

/**
 * Hand-drawn signature with mouse, touch or pen (Pointer Events). Reports a PNG data URL once
 * there is enough ink, or "" when empty. Strokes are always dark on a paper-white pad so the
 * saved image reads correctly in documents whatever the app theme.
 */
export function SignaturePad({ onChange, label = "Draw your signature" }: { onChange: (png: string) => void; label?: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const drawing = useRef(false);
  const last = useRef<{ x: number; y: number } | null>(null);
  const ink = useRef(0);
  const [empty, setEmpty] = useState(true);
  const [dirty, setDirty] = useState(false);

  useEffect(() => {
    const c = canvas.current!;
    const dpr = Math.max(1, window.devicePixelRatio || 1);
    const w = c.clientWidth;
    c.width = Math.round(w * dpr);
    c.height = Math.round(HEIGHT * dpr);
    const ctx = c.getContext("2d")!;
    ctx.scale(dpr, dpr);
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.strokeStyle = "#111111";
    ctx.lineWidth = 2.4;
  }, []);

  const point = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };

  const exportPng = () => {
    const c = canvas.current!;
    const out = document.createElement("canvas");
    const scale = EXPORT_WIDTH / c.width;
    out.width = EXPORT_WIDTH;
    out.height = Math.round(c.height * scale);
    out.getContext("2d")!.drawImage(c, 0, 0, out.width, out.height);
    return out.toDataURL("image/png");
  };

  const down = (e: React.PointerEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    // Keep receiving moves if the stroke leaves the pad. Optional: it can throw if the pointer is already gone.
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* drawing still works without capture */ }
    drawing.current = true;
    setDirty(true);
    setEmpty(false);
    last.current = point(e);
    const ctx = e.currentTarget.getContext("2d")!;
    ctx.beginPath();
    ctx.arc(last.current.x, last.current.y, 1.1, 0, Math.PI * 2);
    ctx.fillStyle = "#111111";
    ctx.fill();
  };
  const move = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!drawing.current || !last.current) return;
    const ctx = e.currentTarget.getContext("2d")!;
    // Coalesced events give smooth lines on fast strokes and high-rate pens.
    const coalesced = e.nativeEvent.getCoalescedEvents?.() ?? [];
    const events = coalesced.length ? coalesced : [e.nativeEvent];
    const r = e.currentTarget.getBoundingClientRect();
    ctx.beginPath();
    ctx.moveTo(last.current.x, last.current.y);
    for (const ev of events) {
      const p = { x: ev.clientX - r.left, y: ev.clientY - r.top };
      ink.current += Math.hypot(p.x - last.current.x, p.y - last.current.y);
      ctx.lineTo(p.x, p.y);
      last.current = p;
    }
    ctx.stroke();
  };
  const up = () => {
    if (!drawing.current) return;
    drawing.current = false;
    last.current = null;
    const enough = ink.current >= MIN_INK;
    setEmpty(!enough);
    onChange(enough ? exportPng() : "");
  };
  const clear = () => {
    const c = canvas.current!;
    c.getContext("2d")!.clearRect(0, 0, c.width, c.height);
    ink.current = 0;
    setEmpty(true);
    setDirty(false);
    onChange("");
  };

  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center justify-between">
        <span className="text-[13px] font-medium text-ink">{label} <span className="text-bad">*</span></span>
        <button type="button" onClick={clear} disabled={!dirty} className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-medium text-muted hover:bg-sunken hover:text-ink disabled:opacity-40">
          <Icon name="refresh" size={12} /> Clear
        </button>
      </div>
      <div className="relative overflow-hidden rounded-2xl border border-line-strong bg-white">
        <canvas
          ref={canvas}
          role="img"
          aria-label={empty ? "Signature pad, empty. Draw with a mouse, finger or pen." : "Signature pad, signature drawn."}
          style={{ height: HEIGHT, touchAction: "none" }}
          className="block w-full cursor-crosshair"
          onPointerDown={down}
          onPointerMove={move}
          onPointerUp={up}
          onPointerCancel={up}
          onPointerLeave={(e) => { if (e.buttons === 0) up(); }}
        />
        <div aria-hidden className="pointer-events-none absolute inset-x-6 bottom-9 border-b border-dashed border-[#c9cdc6]" />
        <span aria-hidden className="pointer-events-none absolute bottom-3 left-6 text-[11px] text-[#8a8f87]">✕ Sign above the line</span>
        {!dirty && <span aria-hidden className="pointer-events-none absolute inset-0 grid place-items-center pb-6 text-sm text-[#a3a7a1]">Draw with mouse, finger or pen</span>}
      </div>
    </div>
  );
}
