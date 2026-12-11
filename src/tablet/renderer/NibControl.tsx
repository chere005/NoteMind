import React, { useMemo } from 'react';
import { pressureScale } from '@notemind/core';
import { NIB_LIMITS, createNib, isDefaultNib, kindWidth, nibTaper, nibTaperEnd, type NibSettings } from './penKinds';
import { resetNib, setNib, usePenSettings } from './penSettings';
import { smoothLine, strokeOutline } from './strokeOutline';

/** The fountain pen's nib settings (penKinds.ts), in the pen menu's Nib submenu. Short labels; the tooltips explain. */
const FIELDS: { name: keyof NibSettings; label: string; title: string; step: number; show(value: number): string }[] = [
  { name: 'angle', label: 'Angle', title: 'Nib angle: the direction that draws the thinnest line', step: 1, show: v => Math.round(v) + '°' },
  { name: 'edge', label: 'Edge', title: 'How thin the hairline along the nib’s edge is', step: 0.01, show: v => Math.round(v * 100) + '%' },
  { name: 'contrast', label: 'Contrast', title: 'Thin-to-thick contrast between a light touch and a full press', step: 0.01, show: v => Math.round(v * 100) + '%' },
  { name: 'curve', label: 'Pressure', title: 'Pressure response: lower swells early, higher needs a firmer press', step: 0.05, show: v => v.toFixed(2) },
  { name: 'entry', label: 'Entry', title: 'Taper at the start of each stroke', step: 0.05, show: v => Math.round(v * 100) + '%' },
  { name: 'exit', label: 'Exit', title: 'Taper at the end of each stroke', step: 0.05, show: v => Math.round(v * 100) + '%' },
  { name: 'flow', label: 'Flow', title: 'Ink flow: wetter ink swells slightly and blends thick into thin', step: 0.01, show: v => Math.round(v * 100) + '%' },
];

const PREVIEW = { width: 228, height: 60 };

/** Three looped letters (a prolate trochoid, like a cursive "lll") written by the nib, with the pen pressed hardest mid-way. */
export function nibPreviewPath(nib: NibSettings, penWidth: number): { fill: string; line: string; spine: number } {
  const wide = kindWidth('fountain', Math.min(penWidth, 5)), taper = nibTaper(wide), pen = createNib(taper, nib);
  const turns = 6 * Math.PI, roll = (PREVIEW.width - 44) / turns, reach = 16, count = 220;
  const points: { x: number; y: number }[] = [], pressures: number[] = [];
  let previous = { x: 0, y: 0 };
  for (let i = 0; i <= count; i++) {
    const t = Math.PI + i / count * turns;
    const point = { x: 22 + roll * (t - Math.PI) - reach * Math.sin(t), y: PREVIEW.height / 2 - reach * Math.cos(t) };
    pressures.push(pen.next(point.x - previous.x, point.y - previous.y, i ? 8 : 0, 0.15 + 0.85 * Math.sin(i / count * Math.PI)));
    points.push(point); previous = point;
  }
  nibTaperEnd(pressures, points.map(p => ({ x: p.x / PREVIEW.width, y: p.y / PREVIEW.height })), PREVIEW, taper * nib.exit);
  const widths = pressures.map(p => Math.max(0.25, wide * pressureScale(p)));
  return { fill: strokeOutline(points, widths), line: smoothLine(points), spine: Math.max(0.25, Math.min(...widths) * 0.6) };
}

export function NibControl({ penWidth }: { penWidth: number }) {
  const nib = usePenSettings().nib;
  // An SVG in currentColor, so the preview follows the light or dark menu without redrawing.
  const preview = useMemo(() => nibPreviewPath(nib, penWidth), [nib, penWidth]);
  return <div className="nib-control" data-bar="nib-control">
    <svg className="nib-preview" data-bar="nib-preview" aria-hidden="true" width={PREVIEW.width} height={PREVIEW.height} viewBox={`0 0 ${PREVIEW.width} ${PREVIEW.height}`}>
      <path d={preview.fill} fill="currentColor" stroke="none" />
      <path d={preview.line} fill="none" stroke="currentColor" strokeWidth={preview.spine} strokeLinecap="round" strokeLinejoin="round" />
    </svg>
    {FIELDS.map(field => {
      const [low, high] = NIB_LIMITS[field.name];
      return <label className="nib-row" key={field.name} title={field.title}>
        <span>{field.label}</span>
        <input type="range" min={low} max={high} step={field.step} value={nib[field.name]} data-nib={field.name} aria-label={field.label}
          onChange={event => setNib({ [field.name]: Number(event.target.value) })} />
        <output>{field.show(nib[field.name])}</output>
      </label>;
    })}
    <button type="button" className="nib-reset" data-bar="nib-reset" disabled={isDefaultNib(nib)} title="Back to the classic fountain nib" onClick={resetNib}>Reset</button>
  </div>;
}
