"use client";

import { useEffect, useState } from "react";
import { lang, tr } from "@/lib/i18n";

/** The places whose publications the product follows. */
const PLACES = [
  { mark: "A", city: "Abidjan", of: "BRVM", zone: "Africa/Abidjan" },
  { mark: "F", city: tr("Frankfurt"), of: tr("ECB"), zone: "Europe/Berlin" },
  { mark: "N", city: "New York", of: "SEC", zone: "America/New_York" },
];

function clock(zone: string, now: Date) {
  const part = Object.fromEntries(new Intl.DateTimeFormat("en-GB", { timeZone: zone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(now).map((p) => [p.type, p.value]));
  return { text: `${part.hour}:${part.minute}`, turn: ((Number(part.hour) + Number(part.minute) / 60 - 12) / 24) * 360 };
}
const at = (turn: number, r: number) => { const a = (turn * Math.PI) / 180; return [Math.sin(a) * r, -Math.cos(a) * r] as const; };

/** A 24-hour dial, noon at the top, with the current local time of each place. */
export function MarketDial() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => { const t = setInterval(() => setNow(new Date()), 10_000); return () => clearInterval(t); }, []);
  const places = PLACES.map((p) => ({ ...p, ...clock(p.zone, now) }));
  return (
    <figure>
      <svg viewBox="-230 -230 460 460" className="w-full max-w-[29rem]" aria-hidden="true">
        <path d={`M ${at(-90, 168).join(" ")} A 168 168 0 0 0 ${at(90, 168).join(" ")} Z`} fill="#000" opacity="0.2" />
        {Array.from({ length: 96 }, (_, i) => {
          const hour = i % 4 === 0, main = i % 24 === 0;
          const [x1, y1] = at(i * 3.75, 180), [x2, y2] = at(i * 3.75, main ? 156 : hour ? 166 : 173);
          return <line key={i} x1={x1} y1={y1} x2={x2} y2={y2} stroke="#fff" strokeWidth={main ? 3 : hour ? 1.75 : 1} opacity={hour ? 1 : 0.55} />;
        })}
        {[["12", 0], ["18", 90], ["0", 180], ["6", 270]].map(([t, turn]) => { const [x, y] = at(Number(turn), 136); return <text key={t} x={x} y={y} dy="0.35em" textAnchor="middle" fill="#fff" fontSize="19" fontWeight="600">{t}</text>; })}
        {places.map((p, i) => {
          const [x, y] = at(p.turn, 180), [tx, ty] = at(p.turn, 207), [hx, hy] = at(p.turn, i === 0 ? 0 : 60);
          return <g key={p.city}><line x1={hx} y1={hy} x2={x} y2={y} stroke="#fff" strokeWidth={i === 0 ? 4 : 1.75} strokeLinecap="round" /><circle cx={tx} cy={ty} r="14" fill="#fff" /><text x={tx} y={ty} dy="0.36em" textAnchor="middle" fontSize="15" fontWeight="700" fill="#1b44c8">{p.mark}</text></g>;
        })}
        <circle r="8" fill="#fff" />
      </svg>
      <figcaption className="mt-8 grid max-w-[29rem] grid-cols-3 gap-4">
        {places.map((p) => (
          <div key={p.city} className="border-t-2 border-white pt-2.5">
            <time className="block text-[26px] leading-8 font-semibold tracking-tight" lang={lang}>{p.text}</time>
            <span className="block text-[13px]">{p.city}, {p.of}</span>
          </div>
        ))}
      </figcaption>
    </figure>
  );
}
