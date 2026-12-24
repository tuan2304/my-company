'use client';

import { useEffect, useRef } from 'react';
import { drawPerson } from '@/office/characters';
import { TEAM_COLORS } from '@/office/layout';
import { lookFor, type Look } from '@/office/look';
import type { TeamSummary } from '@/lib/types';

export interface Face {
  look: Look;
  color: string;
}

const hex = (n: number) => `#${n.toString(16).padStart(6, '0')}`;
const OWNER_COLOR = '#f2c14e';
export const ownerFace: Face = { look: lookFor('Chủ', OWNER_COLOR, { crown: true, director: false }), color: OWNER_COLOR };

/** Khuôn mặt của từng người, đúng tóc, áo và màu team như trong văn phòng. */
export function facesOf(teams: TeamSummary[]): Map<string, Face> {
  const faces = new Map<string, Face>();
  let index = 0;
  for (const team of teams) {
    const director = team.id === 'management';
    const color = director ? '#5b678c' : hex(TEAM_COLORS[index % TEAM_COLORS.length]);
    if (!director && team.kind !== 'technical') index += 1;
    for (const m of team.members) faces.set(m.name, { color, look: lookFor(m.name, color, { crown: m.isLead, director }) });
  }
  return faces;
}

/** Ảnh đại diện pixel: đầu và vai của nhân vật trên nền màu team. */
export default function Avatar({ face, size = 32 }: { face: Face | undefined; size?: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const g = ref.current?.getContext('2d');
    if (!g) return;
    g.clearRect(0, 0, 18, 18);
    if (face) drawPerson(g, { look: face.look, heading: 0, arms: 'down', walking: false, seated: false, t: 1 }, 9, 16);
  }, [face]);
  return (
    <span className="avatar" aria-hidden="true" style={{ width: size, height: size, background: face ? `color-mix(in srgb, ${face.color} 34%, var(--panel))` : 'var(--fill-2)' }}>
      <canvas ref={ref} width={18} height={18} />
    </span>
  );
}
